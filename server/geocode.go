package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	geocodeTimeout  = 5 * time.Second
	geocodeCacheTTL = 24 * time.Hour
)

var geocodeHTTPClient = &http.Client{
	Timeout: geocodeTimeout,
	// An automatic redirect would bypass the shared request limiter.
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}
var geocodeCache = newProviderCache(geocodeCacheTTL, geocodeTimeout, parseGeocode)
var reverseGeocodeCache = newProviderCache(geocodeCacheTTL, geocodeTimeout, parseReverseGeocode)
var nominatimLimiter = newRequestLimiter(time.Second)

// Serialize start times across search and reverse, including queued callers.
// Canceled waiters leave without reserving future slots.
type requestLimiter struct {
	gate     chan struct{}
	interval time.Duration
	next     time.Time
}

func newRequestLimiter(interval time.Duration) *requestLimiter {
	return &requestLimiter{gate: make(chan struct{}, 1), interval: interval}
}

func (l *requestLimiter) wait(ctx context.Context) error {
	select {
	case l.gate <- struct{}{}:
		defer func() { <-l.gate }()
	case <-ctx.Done():
		return ctx.Err()
	}
	if delay := time.Until(l.next); delay > 0 {
		timer := time.NewTimer(delay)
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	l.next = time.Now().Add(l.interval)
	return nil
}

type Location struct {
	Lat float64 `json:"lat"`
	Lng float64 `json:"lng"`
}

type Bounds struct {
	Northeast Location `json:"northeast"`
	Southwest Location `json:"southwest"`
}

type Geometry struct {
	Location     Location `json:"location"`
	LocationType string   `json:"location_type"`
	Viewport     Bounds   `json:"viewport"`
}

type GeocodeResult struct {
	FormattedAddress string   `json:"formatted_address"`
	Geometry         Geometry `json:"geometry"`
}

var errLocationNotFound = errors.New("location not found")

// NominatimSearchResult represents a result from Nominatim search endpoint
type NominatimSearchResult struct {
	Lat         string `json:"lat"`
	Lon         string `json:"lon"`
	DisplayName string `json:"display_name"`
}

// NominatimReverseResult represents a result from Nominatim reverse endpoint
type NominatimReverseResult struct {
	Lat         string `json:"lat"`
	Lon         string `json:"lon"`
	DisplayName string `json:"display_name"`
}

func parseCoordinates(latitude, longitude string) (float64, float64, error) {
	lat, err := strconv.ParseFloat(latitude, 64)
	if err != nil || math.IsNaN(lat) || math.Abs(lat) > 90 {
		return 0, 0, errors.New("Invalid latitude")
	}
	lng, err := strconv.ParseFloat(longitude, 64)
	if err != nil || math.IsNaN(lng) || math.Abs(lng) > 180 {
		return 0, 0, errors.New("Invalid longitude")
	}
	return lat, lng, nil
}

func nominatimRequest(path string, params url.Values) func(context.Context) ([]byte, error) {
	client, limiter := geocodeHTTPClient, nominatimLimiter
	return func(ctx context.Context) ([]byte, error) {
		params.Set("format", "json")
		urlStr := "https://nominatim.openstreetmap.org/" + path + "?" + params.Encode()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, urlStr, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("User-Agent", "rainbgone/1.0")
		if err := limiter.wait(ctx); err != nil {
			return nil, err
		}
		resp, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("geocoding returned HTTP %d", resp.StatusCode)
		}
		return readProviderBody(resp.Body, maxGeocodeBytes)
	}
}

func geocode(ctx context.Context, address string) (*GeocodeResult, error) {
	params := url.Values{"q": {address}, "limit": {"1"}}
	return geocodeCache.get(ctx, address, nominatimRequest("search", params))
}

func parseGeocode(body []byte) (*GeocodeResult, error) {
	var nominatimResults []NominatimSearchResult
	err := json.Unmarshal(body, &nominatimResults)
	if err != nil {
		return nil, fmt.Errorf("error parsing geocoding response: %w", err)
	}

	if nominatimResults == nil {
		return nil, errors.New("invalid geocoding response")
	}
	if len(nominatimResults) == 0 {
		return nil, errLocationNotFound
	}

	nomResult := nominatimResults[0]
	lat, lng, err := parseCoordinates(nomResult.Lat, nomResult.Lon)
	if err != nil {
		return nil, err
	}

	return &GeocodeResult{
		FormattedAddress: nomResult.DisplayName,
		Geometry: Geometry{
			Location: Location{
				Lat: lat,
				Lng: lng,
			},
		},
	}, nil
}

func reverseGeocode(ctx context.Context, lat, lng float64) (*GeocodeResult, error) {
	cacheKey := fmt.Sprintf("%f,%f", lat, lng)
	params := url.Values{"lat": {fmt.Sprintf("%f", lat)}, "lon": {fmt.Sprintf("%f", lng)}}
	return reverseGeocodeCache.get(ctx, cacheKey, nominatimRequest("reverse", params))
}

func parseReverseGeocode(body []byte) (*GeocodeResult, error) {
	var nomResult NominatimReverseResult
	err := json.Unmarshal(body, &nomResult)
	if err != nil {
		return nil, fmt.Errorf("error parsing reverse geocoding response: %w", err)
	}

	latParsed, err := strconv.ParseFloat(nomResult.Lat, 64)
	if err != nil {
		return nil, fmt.Errorf("error parsing lat: %w", err)
	}
	lngParsed, err := strconv.ParseFloat(nomResult.Lon, 64)
	if err != nil {
		return nil, fmt.Errorf("error parsing lon: %w", err)
	}

	return &GeocodeResult{
		FormattedAddress: nomResult.DisplayName,
		Geometry: Geometry{
			Location: Location{
				Lat: latParsed,
				Lng: lngParsed,
			},
		},
	}, nil
}

func GeocodeHandler(w http.ResponseWriter, r *http.Request) {
	address := strings.TrimSpace(r.URL.Query().Get("address"))
	if address == "" {
		http.Error(w, "Address required", http.StatusBadRequest)
		return
	}
	geocodeResp, err := geocode(r.Context(), address)
	if errors.Is(err, errLocationNotFound) {
		http.Error(w, "Location not found", http.StatusNotFound)
		return
	}
	if err != nil {
		http.Error(w, "Location search unavailable", http.StatusBadGateway)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(geocodeResp)
}
