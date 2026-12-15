package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"maps"
	"net/http"
	"net/url"
	"time"
)

const (
	forecastCacheTTL = time.Minute
	weatherTimeout   = 10 * time.Second
)

var forecastHTTPClient = &http.Client{Timeout: weatherTimeout}
var forecastCache = newProviderCache(forecastCacheTTL, weatherTimeout, parseForecast)
var timeMachineCache = newProviderCache(forecastCacheTTL, weatherTimeout, historicalHours)

// Concurrent callers share a parsed forecast. Only the top-level response
// fields change per request, so nested provider data can remain read-only.
type forecastData struct {
	fields   map[string]any
	location *time.Location
	hours    []forecastHour
}

type forecastHour struct {
	timestamp int64
	fields    map[string]any
}

func getForecast(ctx context.Context, lat, lon float64) (*forecastData, error) {
	cacheKey := fmt.Sprintf("%f,%f", lat, lon)
	requestURL := fmt.Sprintf("https://api.pirateweather.net/forecast/%s/%f,%f?extend=hourly", appConfig.pirateWeatherKey, lat, lon)
	return forecastCache.get(ctx, cacheKey, weatherRequest(requestURL, "weather provider"))
}

func weatherRequest(requestURL, provider string) func(context.Context) ([]byte, error) {
	client := forecastHTTPClient
	return func(ctx context.Context) ([]byte, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, requestURL, nil)
		if err != nil {
			return nil, fmt.Errorf("invalid %s request", provider)
		}
		resp, err := client.Do(req)
		if err != nil {
			// net/http errors include the full URL, whose path contains the API key.
			return nil, fmt.Errorf("%s request failed", provider)
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil, fmt.Errorf("%s returned status %d", provider, resp.StatusCode)
		}
		body, err := readProviderBody(resp.Body, maxForecastBytes)
		if err != nil {
			return nil, fmt.Errorf("error reading %s data", provider)
		}
		return body, nil
	}
}

// getTimeMachine fetches the Time Machine forecast anchored at `ts`. Unlike the regular
// forecast (whose hourly series starts at the current hour), this returns a clean
// midnight-to-midnight block for the location's local day — used to backfill the
// hours of today that have already elapsed.
//
// The timestamp matters more than the doc suggests: the upstream API is inconsistent
// when asked about "now" — depending on which backend instance answers, it sometimes
// returns the historical local day (what we want) and sometimes a forward-looking
// forecast starting at the current hour (useless for backfill, and silently discarded
// by mergeHourlyFromMidnight's cutoff filter). Passing a timestamp anchored well inside
// the elapsed part of the local day (the caller uses local midnight) got a 6/6 historical
// response in testing, vs. 5/6 for a raw `time.Now()`. See ForecastHandler for how `ts`
// is derived from the location's timezone.
func getTimeMachine(ctx context.Context, lat, lon float64, ts int64) ([]forecastHour, error) {
	cacheKey := fmt.Sprintf("%f,%f,%d", lat, lon, ts)
	baseURL := "https://timemachine.pirateweather.net/forecast"
	apiKey := appConfig.pirateWeatherKey
	params := url.Values{}
	params.Add("exclude", "minutely,alerts")
	requestURL := fmt.Sprintf("%s/%s/%f,%f,%d?%s", baseURL, apiKey, lat, lon, ts, params.Encode())

	return timeMachineCache.get(ctx, cacheKey, weatherRequest(requestURL, "time machine"))
}

// Return usable hours alongside an error for partial responses. The handler can
// still backfill these hours, and the next request retries the provider.
func historicalHours(body []byte) ([]forecastHour, error) {
	var history map[string]any
	if json.Unmarshal(body, &history) != nil {
		return nil, errors.New("invalid time machine response")
	}
	block, _ := history["hourly"].(map[string]any)
	rows, _ := block["data"].([]any)
	hours := parseHours(rows)
	if len(hours) == 0 || len(hours) != len(rows) {
		return hours, errors.New("missing or invalid historical hours")
	}
	return hours, nil
}

// Both series have validated timestamps. Prefer the regular forecast from
// its first hour onward, even when Time Machine also includes future hours.
func mergeHourlyFromMidnight(forecast, history []forecastHour) []forecastHour {
	if len(history) == 0 || len(forecast) == 0 {
		return forecast
	}
	cutoff := forecast[0].timestamp
	// Each chart slot represents one elapsed hour, including across DST changes.
	// Walk back from the seam so a missing hour never compresses the timeline.
	end := len(history)
	for end > 0 && history[end-1].timestamp >= cutoff {
		end--
	}
	start := end
	for start > 0 && history[start-1].timestamp == cutoff-3600 {
		start--
		cutoff -= 3600
	}
	if start == end {
		return forecast
	}
	return append(history[start:end:end], forecast...)
}

func (f *forecastData) response(address string, history []forecastHour) map[string]any {
	hours := mergeHourlyFromMidnight(f.hours, history)
	rows := make([]map[string]any, len(hours))
	for i, hour := range hours {
		rows[i] = hour.fields
	}
	result := maps.Clone(f.fields)
	result["hourlyFromMidnight"] = rows
	result["formatted_address"] = address
	return result
}

type reverseGeocodeResult struct {
	result *GeocodeResult
	err    error
}

func ForecastHandler(w http.ResponseWriter, r *http.Request) {
	params := r.URL.Query()

	lat, lng, err := parseCoordinates(params.Get("lat"), params.Get("lng"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	ctx, cancel := context.WithCancel(r.Context())
	geocodeCh := make(chan reverseGeocodeResult, 1)
	go func() {
		geocodeResp, err := reverseGeocode(ctx, lat, lng)
		geocodeCh <- reverseGeocodeResult{
			result: geocodeResp,
			err:    err,
		}
	}()

	forecast, err := getForecast(ctx, lat, lng)
	if err != nil {
		cancel()
		<-geocodeCh
		http.Error(w, "Error fetching weather data", http.StatusBadGateway)
		return
	}
	// Start history as soon as we know the timezone, even if reverse geocoding is still pending.
	loc := forecast.location
	now := time.Now().In(loc)
	midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc).Unix()

	history, err := getTimeMachine(ctx, lat, lng, midnight)
	if err != nil {
		log.Printf("time machine backfill incomplete: %v", err)
	}

	geocodeResp := <-geocodeCh
	formattedAddress := fmt.Sprintf("%f, %f", lat, lng)
	if geocodeResp.err == nil && geocodeResp.result != nil && geocodeResp.result.FormattedAddress != "" {
		formattedAddress = geocodeResp.result.FormattedAddress
	} else {
		log.Print("reverse geocode unavailable, using coordinates for the forecast address")
	}

	cancel()
	responseBytes, err := json.Marshal(forecast.response(formattedAddress, history))
	if err != nil {
		http.Error(w, fmt.Sprintf("Error generating response: %v", err), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(responseBytes)
}
