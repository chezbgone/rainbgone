package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	maxTemperatureLabelPoints   = 12
	maxPendingTemperaturePoints = 64
	temperatureLabelTimeout     = 6 * time.Second
	temperatureLabelTTL         = 24 * time.Hour
)

type temperaturePoint struct{ lat, lng float64 }

type temperatureFrame struct{ run, validTime time.Time }

type temperatureLookup struct {
	done  chan struct{}
	value *float64
}

type temperatureSampler struct {
	client  *http.Client
	cache   *cache
	slots   chan struct{}
	mu      sync.Mutex
	pending map[string]*temperatureLookup
}

func newTemperatureSampler(client *http.Client) *temperatureSampler {
	values := newCache()
	values.maxEntries = 2048
	return &temperatureSampler{
		client:  client,
		cache:   values,
		slots:   make(chan struct{}, 6),
		pending: make(map[string]*temperatureLookup),
	}
}

var geoMetTemperatures = newTemperatureSampler(http.DefaultClient)

func temperatureLabelsHandler(sampler *temperatureSampler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		run, runErr := time.Parse(time.RFC3339, query.Get("run"))
		validTime, timeErr := time.Parse(time.RFC3339, query.Get("time"))
		rawPoints := query["point"]
		if runErr != nil || timeErr != nil || validTime.Before(run) ||
			len(rawPoints) == 0 || len(rawPoints) > maxTemperatureLabelPoints {
			http.Error(w, "invalid temperature label query", http.StatusBadRequest)
			return
		}

		points := make([]temperaturePoint, len(rawPoints))
		for i, raw := range rawPoints {
			latText, lngText, _ := strings.Cut(raw, ",")
			lat, latErr := strconv.ParseFloat(latText, 64)
			lng, lngErr := strconv.ParseFloat(lngText, 64)
			if latErr != nil || lngErr != nil || math.IsNaN(lat) || math.IsNaN(lng) ||
				math.Abs(lat) > 85.0512 || math.Abs(lng) > 180 {
				http.Error(w, "invalid temperature label point", http.StatusBadRequest)
				return
			}
			// Normalize precision to share lookups for the same city.
			points[i] = temperaturePoint{
				lat: math.Round(lat*1e4)/1e4 + 0,
				lng: math.Round(lng*1e4)/1e4 + 0,
			}
		}

		frame := temperatureFrame{run.UTC().Truncate(time.Second), validTime.UTC().Truncate(time.Second)}
		values := make([]*float64, len(points))
		var group sync.WaitGroup
		for i, point := range points {
			group.Add(1)
			go func() {
				defer group.Done()
				values[i] = sampler.sample(r.Context(), frame, point)
			}()
		}
		group.Wait()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(struct {
			Celsius []*float64 `json:"celsius"`
		}{Celsius: values})
	}
}

func (s *temperatureSampler) sample(ctx context.Context, frame temperatureFrame, point temperaturePoint) *float64 {
	key := fmt.Sprintf("%s/%s/%.4f,%.4f", frame.run.Format(time.RFC3339), frame.validTime.Format(time.RFC3339), point.lat, point.lng)
	s.mu.Lock()
	if cached, ok := s.cache.Get(key); ok {
		s.mu.Unlock()
		value, _ := strconv.ParseFloat(string(cached), 64)
		return &value
	}

	lookup := s.pending[key]
	if lookup == nil {
		if ctx.Err() != nil || len(s.pending) >= maxPendingTemperaturePoints {
			s.mu.Unlock()
			return nil
		}
		lookup = &temperatureLookup{done: make(chan struct{})}
		s.pending[key] = lookup
		go s.completeLookup(key, lookup, frame, point)
	}
	s.mu.Unlock()

	select {
	case <-lookup.done:
		return lookup.value
	case <-ctx.Done():
		return nil
	}
}

func (s *temperatureSampler) completeLookup(key string, lookup *temperatureLookup, frame temperatureFrame, point temperaturePoint) {
	// The lookup is shared, so an individual browser leaving does not cancel it.
	ctx, cancel := context.WithTimeout(context.Background(), temperatureLabelTimeout)
	defer cancel()
	select {
	case s.slots <- struct{}{}:
		lookup.value = s.fetchPoint(ctx, frame, point)
		<-s.slots
	case <-ctx.Done():
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if lookup.value != nil {
		s.cache.Set(key, strconv.AppendFloat(nil, *lookup.value, 'g', -1, 64), temperatureLabelTTL)
	}
	delete(s.pending, key)
	close(lookup.done)
}

func (s *temperatureSampler) fetchPoint(ctx context.Context, frame temperatureFrame, point temperaturePoint) *float64 {
	const earthRadius = 6378137
	latitude := point.lat * math.Pi / 180
	x := earthRadius * point.lng * math.Pi / 180
	y := earthRadius * math.Asinh(math.Tan(latitude))
	// An odd-sized Web Mercator image places the city at the center of pixel (5, 5).
	const padding = 10000
	query := url.Values{
		"SERVICE":            {"WMS"},
		"VERSION":            {"1.3.0"},
		"REQUEST":            {"GetFeatureInfo"},
		"CRS":                {"EPSG:3857"},
		"BBOX":               {fmt.Sprintf("%.3f,%.3f,%.3f,%.3f", x-padding, y-padding, x+padding, y+padding)},
		"WIDTH":              {"11"},
		"HEIGHT":             {"11"},
		"I":                  {"5"},
		"J":                  {"5"},
		"FORMAT":             {"image/png"},
		"INFO_FORMAT":        {"application/json"},
		"LAYERS":             {temperatureLayer},
		"QUERY_LAYERS":       {temperatureLayer},
		"TIME":               {frame.validTime.Format(time.RFC3339)},
		"DIM_REFERENCE_TIME": {frame.run.Format(time.RFC3339)},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, geoMetURL+"?"+query.Encode(), nil)
	if err != nil {
		return nil
	}
	response, err := s.client.Do(req)
	if err != nil {
		return nil
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil
	}

	var result struct {
		Features []struct {
			Properties struct {
				Value *float64  `json:"value"`
				Time  time.Time `json:"time"`
				Run   time.Time `json:"dim_reference_time"`
			} `json:"properties"`
		} `json:"features"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(&result); err != nil || len(result.Features) == 0 {
		return nil
	}
	sample := result.Features[0].Properties
	if !sample.Time.Equal(frame.validTime) || !sample.Run.Equal(frame.run) {
		return nil
	}
	return sample.Value
}
