package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const testForecast = `{
	"timezone":"America/Los_Angeles",
	"currently":{"time":1794351600,"icon":"rain","summary":"Rain","temperature":50,"apparentTemperature":48,"windSpeed":5,"humidity":0.8,"dewPoint":44,"uvIndex":1,"visibility":10,"pressure":1010},
	"minutely":{"summary":"Rain","data":[]},
	"hourly":{"summary":"Rain","data":[{"time":1794351600,"temperature":50,"precipIntensity":0.1,"precipType":"rain","cloudCover":1}]},
	"daily":{"summary":"Rain","data":[{"time":1794297600,"icon":"rain","summary":"Rain","temperatureMin":40,"temperatureMax":55,"temperatureLow":40,"temperatureHigh":55,"temperatureMinTime":1794297600,"temperatureMaxTime":1794351600,"sunriseTime":1794322800,"sunsetTime":1794358800,"precipIntensity":0.1}]}
}`

const testLocation = `{"lat":"47","lon":"-122","display_name":"Test location"}`

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func testResponse(status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}
}

type closingBody struct {
	io.ReadCloser
	done chan struct{}
}

func (b closingBody) Close() error {
	err := b.ReadCloser.Close()
	close(b.done)
	return err
}

type forecastProviders struct {
	forecast       func() (*http.Response, error)
	timeMachine    func() (*http.Response, error)
	reverseGeocode func() (*http.Response, error)
}

// Tests never run in parallel: they replace package-level clients and caches. Every
// provider request is intercepted by a transport, including unexpected requests.
func setupForecastTest(t *testing.T, providers forecastProviders) func() *httptest.ResponseRecorder {
	t.Helper()
	oldConfig, oldForecastClient, oldGeocodeClient := appConfig, forecastHTTPClient, geocodeHTTPClient
	oldForecastCache, oldTimeMachineCache, oldGeocodeCache := forecastCache, timeMachineCache, reverseGeocodeCache
	appConfig = config{pirateWeatherKey: "dummy-test-key"}
	forecastCache, timeMachineCache, reverseGeocodeCache = newCache(), newCache(), newCache()
	forecastHTTPClient = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		switch r.URL.Host {
		case "api.pirateweather.net":
			if providers.forecast != nil {
				return providers.forecast()
			}
			return testResponse(http.StatusOK, testForecast), nil
		case "timemachine.pirateweather.net":
			if providers.timeMachine != nil {
				return providers.timeMachine()
			}
			return testResponse(http.StatusServiceUnavailable, ""), nil
		default:
			return nil, fmt.Errorf("unexpected weather provider host %q", r.URL.Host)
		}
	})}
	geocodeDone := make(chan struct{})
	geocodeHTTPClient = &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		resp := testResponse(http.StatusOK, testLocation)
		if providers.reverseGeocode != nil {
			var err error
			resp, err = providers.reverseGeocode()
			if err != nil {
				close(geocodeDone)
				return nil, err
			}
		}
		resp.Body = closingBody{ReadCloser: resp.Body, done: geocodeDone}
		return resp, nil
	})}
	t.Cleanup(func() {
		appConfig, forecastHTTPClient, geocodeHTTPClient = oldConfig, oldForecastClient, oldGeocodeClient
		forecastCache, timeMachineCache, reverseGeocodeCache = oldForecastCache, oldTimeMachineCache, oldGeocodeCache
	})
	return func() *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		ForecastHandler(w, httptest.NewRequest(http.MethodGet, "/forecast?lat=47&lng=-122", nil))
		// A failed forecast can return before geocoding finishes. Wait before retrying or restoring the clients.
		select {
		case <-geocodeDone:
		case <-time.After(2 * time.Second):
			t.Fatal("reverse geocode did not complete")
		}
		return w
	}
}

func TestForecastNetworkErrorDoesNotExposeAPIKey(t *testing.T) {
	request := setupForecastTest(t, forecastProviders{
		forecast: func() (*http.Response, error) { return nil, errors.New("synthetic connection failure") },
	})
	w := request()
	if w.Code < 500 {
		t.Fatalf("expected upstream failure, got %d", w.Code)
	}
	if strings.Contains(w.Body.String(), "dummy-test-key") || strings.Contains(w.Body.String(), "pirateweather.net") {
		t.Fatalf("public error exposes the provider URL: %s", w.Body.String())
	}
}

func TestTimeMachineNetworkErrorDoesNotLogAPIKey(t *testing.T) {
	request := setupForecastTest(t, forecastProviders{
		timeMachine: func() (*http.Response, error) { return nil, errors.New("synthetic connection failure") },
	})
	var logs bytes.Buffer
	oldOutput := log.Writer()
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(oldOutput) })
	w := request()
	if w.Code != http.StatusOK {
		t.Fatalf("best-effort backfill should not block forecast: %d", w.Code)
	}
	if strings.Contains(logs.String(), "dummy-test-key") {
		t.Fatal("time machine error logged the API key")
	}
}

func TestForecastRetriesAfterInvalidProviderResponse(t *testing.T) {
	type responseCase struct {
		name   string
		status int
		body   string
	}
	cases := []responseCase{
		{"unauthorized", http.StatusUnauthorized, `{"message":"Forbidden"}`},
		{"rate limited", http.StatusTooManyRequests, `{"message":"Forbidden"}`},
		{"unavailable", http.StatusServiceUnavailable, `{"message":"Forbidden"}`},
		{"invalid JSON", http.StatusOK, "not JSON"},
		{"null", http.StatusOK, "null"},
		{"array", http.StatusOK, "[]"},
		{"error object", http.StatusOK, `{"message":"Forbidden"}`},
	}
	var valid map[string]json.RawMessage
	if err := json.Unmarshal([]byte(testForecast), &valid); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"currently", "minutely", "hourly", "daily", "timezone"} {
		incomplete := maps.Clone(valid)
		delete(incomplete, field)
		body, err := json.Marshal(incomplete)
		if err != nil {
			t.Fatal(err)
		}
		cases = append(cases, responseCase{"missing " + field, http.StatusOK, string(body)})
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			request := setupForecastTest(t, forecastProviders{
				forecast: func() (*http.Response, error) {
					calls++
					if calls == 1 {
						return testResponse(tc.status, tc.body), nil
					}
					return testResponse(http.StatusOK, testForecast), nil
				},
			})
			for i, wantStatus := range []int{http.StatusBadGateway, http.StatusOK} {
				if got := request().Code; got != wantStatus {
					t.Errorf("request %d: status = %d, want %d", i+1, got, wantStatus)
				}
			}
			if calls != 2 {
				t.Errorf("expected a retry after the invalid response, got %d provider calls", calls)
			}
		})
	}
}

func TestValidForecastIsCached(t *testing.T) {
	calls := 0
	request := setupForecastTest(t, forecastProviders{
		forecast: func() (*http.Response, error) {
			calls++
			return testResponse(http.StatusOK, testForecast), nil
		},
	})
	for range 2 {
		if status := request().Code; status != http.StatusOK {
			t.Fatalf("expected successful forecast, got %d", status)
		}
	}
	if calls != 1 {
		t.Fatalf("expected one provider call, got %d", calls)
	}
}

func TestForecastAddress(t *testing.T) {
	const coordinates = "47.000000, -122.000000"
	for _, tc := range []struct {
		name        string
		status      int
		body        string
		err         error
		wantAddress string
	}{
		{"success", http.StatusOK, testLocation, nil, "Test location"},
		{"no result", http.StatusOK, `{"error":"Unable to geocode"}`, nil, coordinates},
		{"provider error", http.StatusServiceUnavailable, "Unavailable", nil, coordinates},
		{"network failure", 0, "", errors.New("synthetic geocoding outage"), coordinates},
		{"empty address", http.StatusOK, `{"lat":"47","lon":"-122","display_name":""}`, nil, coordinates},
	} {
		t.Run(tc.name, func(t *testing.T) {
			request := setupForecastTest(t, forecastProviders{
				reverseGeocode: func() (*http.Response, error) {
					if tc.err != nil {
						return nil, tc.err
					}
					return testResponse(tc.status, tc.body), nil
				},
			})
			w := request()
			if w.Code != http.StatusOK {
				t.Fatalf("reverse geocode blocked weather: %d", w.Code)
			}
			var forecast map[string]interface{}
			if err := json.Unmarshal(w.Body.Bytes(), &forecast); err != nil {
				t.Fatal(err)
			}
			if forecast["formatted_address"] != tc.wantAddress || forecast["currently"] == nil {
				t.Fatalf("expected intact forecast for %q, got %s", tc.wantAddress, w.Body.String())
			}
		})
	}
}
