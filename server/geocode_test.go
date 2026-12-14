package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func setupGeocodeTest(t *testing.T) {
	t.Helper()
	oldClient, oldCache, oldReverse, oldLimiter := geocodeHTTPClient, geocodeCache, reverseGeocodeCache, nominatimLimiter
	t.Cleanup(func() {
		geocodeHTTPClient, geocodeCache, reverseGeocodeCache, nominatimLimiter = oldClient, oldCache, oldReverse, oldLimiter
	})
	geocodeHTTPClient = &http.Client{CheckRedirect: oldClient.CheckRedirect}
	geocodeCache = newProviderCache(geocodeCacheTTL, geocodeTimeout, parseGeocode)
	reverseGeocodeCache = newProviderCache(geocodeCacheTTL, geocodeTimeout, parseReverseGeocode)
	nominatimLimiter = newRequestLimiter(0)
}

func TestGeocodeRedirectDoesNotBypassLimit(t *testing.T) {
	setupGeocodeTest(t)
	calls := 0
	geocodeHTTPClient.Transport = roundTripFunc(func(*http.Request) (*http.Response, error) {
		calls++
		resp := testResponse(http.StatusFound, "")
		resp.Header.Set("Location", "/redirected")
		return resp, nil
	})
	w := httptest.NewRecorder()
	NewMux().ServeHTTP(w, httptest.NewRequest("GET", "/geocode?address=Seattle", nil))
	if calls != 1 || w.Code != http.StatusBadGateway {
		t.Fatalf("got %d calls and HTTP %d", calls, w.Code)
	}
}

func TestGeocodeHandler(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		body   string
		want   int
	}{
		{"match", 200, "[" + testLocation + "]", 200},
		{"no match", 200, "[]", 404},
		{"oversized", 200, "[" + testLocation + "]" + strings.Repeat(" ", maxGeocodeBytes), 502},
		{"provider error", 503, "[]", 502},
		{"malformed", 200, "private details", 502},
		{"null", 200, "null", 502},
		{"invalid coordinates", 200, `[{"lat":"NaN","lon":"0"}]`, 502},
	} {
		t.Run(tc.name, func(t *testing.T) {
			setupGeocodeTest(t)
			geocodeHTTPClient.Transport = roundTripFunc(func(*http.Request) (*http.Response, error) {
				return testResponse(tc.status, tc.body), nil
			})
			w := httptest.NewRecorder()
			NewMux().ServeHTTP(w, httptest.NewRequest("GET", "/geocode?address=Seattle", nil))
			if w.Code != tc.want || strings.Contains(w.Body.String(), "private details") {
				t.Fatalf("got %d %s, want %d", w.Code, w.Body, tc.want)
			}
			if tc.want == 200 {
				var result GeocodeResult
				if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || result.Geometry.Location != (Location{Lat: 47, Lng: -122}) {
					t.Fatalf("unexpected result %s", w.Body)
				}
			}
		})
	}
}

func TestGeocodeBlankAddress(t *testing.T) {
	oldClient := geocodeHTTPClient
	t.Cleanup(func() { geocodeHTTPClient = oldClient })
	geocodeHTTPClient = &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		t.Fatal("blank address reached provider")
		return nil, nil
	})}
	w := httptest.NewRecorder()
	NewMux().ServeHTTP(w, httptest.NewRequest("GET", "/geocode?address=+", nil))
	if w.Code != http.StatusBadRequest {
		t.Fatalf("got %d, want 400", w.Code)
	}
}
