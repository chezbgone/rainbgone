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

type forecastProviders struct {
	forecast       func() (*http.Response, error)
	timeMachine    func() (*http.Response, error)
	reverseGeocode func() (*http.Response, error)
}

// Tests never run in parallel: they replace package-level clients and caches. Every
// provider request is intercepted by a transport, including unexpected requests.
func setupForecastTest(t *testing.T, providers forecastProviders) func() *httptest.ResponseRecorder {
	t.Helper()
	setupGeocodeTest(t)
	oldConfig, oldForecastClient := appConfig, forecastHTTPClient
	oldForecastCache, oldTimeMachineCache := forecastCache, timeMachineCache
	appConfig = config{pirateWeatherKey: "dummy-test-key"}
	forecastCache = newProviderCache(forecastCacheTTL, weatherTimeout, parseForecast)
	timeMachineCache = newProviderCache(forecastCacheTTL, weatherTimeout, historicalHours)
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

	geocodeHTTPClient.Transport = roundTripFunc(func(*http.Request) (*http.Response, error) {
		if providers.reverseGeocode != nil {
			return providers.reverseGeocode()
		}
		return testResponse(http.StatusOK, testLocation), nil
	})
	t.Cleanup(func() {
		appConfig, forecastHTTPClient = oldConfig, oldForecastClient
		forecastCache, timeMachineCache = oldForecastCache, oldTimeMachineCache
	})
	return func() *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		ForecastHandler(w, httptest.NewRequest(http.MethodGet, "/forecast?lat=47&lng=-122", nil))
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
		{"oversized", http.StatusOK, testForecast + strings.Repeat(" ", maxForecastBytes)},
		{"null", http.StatusOK, "null"},
		{"array", http.StatusOK, "[]"},
		{"error object", http.StatusOK, `{"message":"Forbidden"}`},
	}
	const firstHour = `{"time":1794351600,"temperature":50,"precipIntensity":0.1,"precipType":"rain","cloudCover":1}`
	for _, change := range []struct{ name, from, to string }{
		{"wrong key case", `"cloudCover"`, `"CloudCover"`},
		{"invalid timezone", "America/Los_Angeles", "Local"},
		{"system timezone", "America/Los_Angeles", "right/UTC"},
		{"posix timezone", "America/Los_Angeles", "posix/Etc/UTC"},
		{"duplicate hour", firstHour, firstHour + "," + firstHour},
		{"reversed hours", firstHour, firstHour + "," + strings.Replace(firstHour, "1794351600", "1794348000", 1)},
		{"missing temperature", `"temperature":50,`, ""},
		{"null icon", `"icon":"rain"`, `"icon":null`},
		{"wrong measurement type", `"windSpeed":5`, `"windSpeed":"5"`},
		{"null minute", `"data":[]`, `"data":[null]`},
		{"missing minute intensity", `"data":[]`, `"data":[{"time":1794351600}]`},
		{"bad second hour", `"cloudCover":1}`, `"cloudCover":1},null`},
		{"missing cloud cover", `,"cloudCover":1`, ""},
		{"invalid day time", "1794297600", "1e20"},
		{"missing temperature minimum", `"temperatureMin":40,`, ""},
		{"null sunrise", `"sunriseTime":1794322800`, `"sunriseTime":null`},
		{"bad region", `"currently":`, `"alerts":[{"title":"Storm","expires":-999,"regions":[{}]}],"currently":`},
		{"bad description", `"currently":`, `"alerts":[{"title":"Storm","expires":-999,"description":{}}],"currently":`},
		{"bad URI", `"currently":`, `"alerts":[{"title":"Storm","expires":-999,"uri":42}],"currently":`},
		{"malformed alerts", `"currently":`, `"alerts":[null],"currently":`},
	} {
		body := strings.Replace(testForecast, change.from, change.to, 1)
		cases = append(cases, responseCase{change.name, http.StatusOK, body})
	}
	var valid map[string]json.RawMessage
	if err := json.Unmarshal([]byte(testForecast), &valid); err != nil {
		t.Fatal(err)
	}
	cases = append(cases, responseCase{"empty hours", http.StatusOK, strings.Replace(testForecast, string(valid["hourly"]), `{"summary":"Rain","data":[]}`, 1)})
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

func TestForecastWithoutOptionalMeasurementsIsCached(t *testing.T) {
	calls := 0
	request := setupForecastTest(t, forecastProviders{
		forecast: func() (*http.Response, error) {
			calls++
			body := strings.Replace(testForecast, `"windSpeed":5,`, "", 1)
			return testResponse(http.StatusOK, strings.Replace(body, `"visibility":10`, `"visibility":null`, 1)), nil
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
		{"oversized", http.StatusOK, testLocation + strings.Repeat(" ", maxGeocodeBytes), nil, coordinates},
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

func TestPartialHistoryIsBestEffortAndRetried(t *testing.T) {
	const hour = `{"time":1794348000,"temperature":45,"precipIntensity":0,"precipType":"none","cloudCover":0}`
	calls := 0
	request := setupForecastTest(t, forecastProviders{
		timeMachine: func() (*http.Response, error) {
			calls++
			rows := hour
			if calls == 1 {
				rows = `{"time":1},null,` + hour + "," + hour + "," + strings.Replace(hour, "1794348000", "1794344400", 1)
			}
			return testResponse(http.StatusOK, `{"hourly":{"data":[`+rows+`]}}`), nil
		},
	})
	for range 3 {
		w := request()
		var result struct {
			Hours []struct{ Time int64 } `json:"hourlyFromMidnight"`
		}
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &result) != nil ||
			len(result.Hours) != 2 || result.Hours[0].Time != 1794348000 || result.Hours[1].Time != 1794351600 {
			t.Fatalf("unexpected merged forecast: %s", w.Body.String())
		}
	}
	if calls != 2 {
		t.Fatalf("expected one retry then a cache hit, got %d requests", calls)
	}
}

func TestForecastCoordinates(t *testing.T) {
	for _, query := range []string{
		"lat=NaN&lng=0", "lat=0&lng=NaN",
		"lat=Inf&lng=0", "lat=0&lng=-Inf",
		"lat=90.001&lng=0", "lat=-90.001&lng=0",
		"lat=0&lng=180.001", "lat=0&lng=-180.001",
		"lat=abc&lng=0", "lat=0",
	} {
		t.Run(query, func(t *testing.T) {
			unexpected := func() (*http.Response, error) {
				t.Error("invalid coordinates reached provider")
				return testResponse(http.StatusOK, testForecast), nil
			}
			setupForecastTest(t, forecastProviders{forecast: unexpected, reverseGeocode: unexpected, timeMachine: unexpected})
			w := httptest.NewRecorder()
			NewMux().ServeHTTP(w, httptest.NewRequest("GET", "/forecast?"+query, nil))
			if w.Code != http.StatusBadRequest {
				t.Errorf("got %d, want 400", w.Code)
			}
		})
	}
	for _, query := range []string{"lat=90&lng=-180", "lat=-90&lng=180"} {
		t.Run(query, func(t *testing.T) {
			setupForecastTest(t, forecastProviders{})
			w := httptest.NewRecorder()
			NewMux().ServeHTTP(w, httptest.NewRequest("GET", "/forecast?"+query, nil))
			if w.Code != http.StatusOK {
				t.Errorf("got %d, want 200", w.Code)
			}
		})
	}
}

func TestOversizedHistoryIsIgnored(t *testing.T) {
	const history = `{"hourly":{"data":[{"time":1794348000,"temperature":45,"precipIntensity":0,"precipType":"none","cloudCover":0}]}}`
	request := setupForecastTest(t, forecastProviders{timeMachine: func() (*http.Response, error) {
		return testResponse(http.StatusOK, history+strings.Repeat(" ", maxForecastBytes)), nil
	}})
	w := request()
	var result struct{ HourlyFromMidnight []any }
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.HourlyFromMidnight) != 1 {
		t.Error("expected forecast without oversized backfill")
	}
}

func TestTimeMachineCacheByLocalMidnight(t *testing.T) {
	calls := 0
	setupForecastTest(t, forecastProviders{
		timeMachine: func() (*http.Response, error) {
			calls++
			return testResponse(http.StatusOK, testForecast), nil
		},
	})
	for _, midnight := range []int64{1794297600, 1794297600, 1794384000} {
		if _, err := getTimeMachine(t.Context(), 47, -122, midnight); err != nil {
			t.Fatal(err)
		}
	}
	if calls != 2 {
		t.Fatalf("expected one request per midnight, got %d", calls)
	}
}

func TestForecastUsesContiguousHistory(t *testing.T) {
	for _, tc := range []struct {
		name          string
		minuteOffsets []int
		wantHours     int
	}{
		{"internal gap", []int{-240, -120, -60, 0, 60}, 3},
		{"gap at forecast", []int{-180, -120, 0}, 1},
		{"off the hour", []int{-90}, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const cutoff = 1794351600
			var rows []string
			for _, offset := range tc.minuteOffsets {
				ts := cutoff + offset*60
				rows = append(rows, fmt.Sprintf(`{"time":%d,"temperature":45,"precipIntensity":0,"precipType":"none","cloudCover":0}`, ts))
			}
			request := setupForecastTest(t, forecastProviders{
				timeMachine: func() (*http.Response, error) {
					return testResponse(http.StatusOK, `{"hourly":{"data":[`+strings.Join(rows, ",")+`]}}`), nil
				},
			})
			w := request()
			var result struct {
				Hours []struct {
					Time        int64
					Temperature int
				} `json:"hourlyFromMidnight"`
			}
			if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Hours) != tc.wantHours {
				t.Fatalf("unexpected merged forecast: %s", w.Body.String())
			}
			for i, h := range result.Hours {
				if h.Time != int64(cutoff-(tc.wantHours-1-i)*3600) {
					t.Fatalf("unexpected timestamps: %v", result.Hours)
				}
			}
			if result.Hours[tc.wantHours-1].Temperature != 50 {
				t.Fatal("history replaced current forecast")
			}
		})
	}
}

func TestForecastResponsesKeepProviderFieldsAndIsolateAdditions(t *testing.T) {
	body := strings.Replace(testForecast, `"timezone":`, `"flags":{"source":"test"},"timezone":`, 1)
	body = strings.Replace(body, `"cloudCover":1`, `"cloudCover":1,"extra":true`, 1)
	forecast, err := parseForecast([]byte(body))
	if err != nil {
		t.Fatal(err)
	}
	history, err := historicalHours([]byte(strings.Replace(body, "1794351600", "1794348000", -1)))
	if err != nil {
		t.Fatal(err)
	}
	first := forecast.response("first", history)
	second := forecast.response("second", nil)
	if first["formatted_address"] != "first" || second["formatted_address"] != "second" ||
		forecast.fields["formatted_address"] != nil || forecast.fields["hourlyFromMidnight"] != nil {
		t.Fatal("response additions leaked between callers")
	}
	for i, response := range []map[string]any{first, second} {
		data, err := json.Marshal(response)
		if err != nil {
			t.Fatal(err)
		}
		type row struct{ Extra bool }
		var result struct {
			Flags              struct{ Source string }
			Hourly             struct{ Data []row }
			HourlyFromMidnight []row
		}
		if err := json.Unmarshal(data, &result); err != nil {
			t.Fatal(err)
		}
		if result.Flags.Source != "test" || len(result.Hourly.Data) != 1 || !result.Hourly.Data[0].Extra ||
			len(result.HourlyFromMidnight) != 2-i {
			t.Fatalf("unexpected response %s", data)
		}
		for _, hour := range result.HourlyFromMidnight {
			if !hour.Extra {
				t.Fatal("lost extra hourly field")
			}
		}
	}
}

func TestInvalidReverseCoordinatesFallBackAndRetry(t *testing.T) {
	for _, coords := range []string{`"lat":"NaN","lon":"0"`, `"lat":"0","lon":"Inf"`, `"lat":"91","lon":"0"`, `"lat":"0","lon":"-181"`} {
		t.Run(coords, func(t *testing.T) {
			calls := 0
			request := setupForecastTest(t, forecastProviders{reverseGeocode: func() (*http.Response, error) {
				calls++
				if calls == 1 {
					return testResponse(200, `{`+coords+`,"display_name":"Invalid"}`), nil
				}
				return testResponse(200, testLocation), nil
			}})
			for _, want := range []string{"47.000000, -122.000000", "Test location"} {
				w := request()
				var result GeocodeResult
				if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.FormattedAddress != want {
					t.Fatalf("wanted %q, got %s", want, w.Body)
				}
			}
		})
	}
}
