package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestServerTimeouts(t *testing.T) {
	s := newServer()
	if s.ReadHeaderTimeout <= 0 || s.ReadTimeout <= 0 || s.IdleTimeout <= 0 || s.WriteTimeout <= 2*forecastHTTPClient.Timeout {
		t.Fatal("server must bound reads and idle connections and allow time for both weather requests")
	}
}

func TestRouteMethods(t *testing.T) {
	mux := NewMux()
	for _, path := range []string{"/forecast", "/geocode", "/temperature-map", "/temperature-map/labels"} {
		for _, method := range []string{"GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"} {
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, httptest.NewRequest(method, path, nil))
			want := http.StatusMethodNotAllowed
			if method == "GET" || method == "HEAD" {
				// Only the map template works without query parameters.
				want = http.StatusBadRequest
				if path == "/temperature-map" {
					want = http.StatusOK
				}
			}
			if w.Code != want {
				t.Errorf("%s %s returned %d, want %d", method, path, w.Code, want)
			}
		}
	}
}

func TestLoadConfig(t *testing.T) {
	t.Chdir(t.TempDir())
	for _, content := range []string{"", "PIRATE_WEATHER_KEY=", `PIRATE_WEATHER_KEY="   "`} {
		t.Run("missing or blank", func(t *testing.T) {
			if err := os.WriteFile(".env", []byte(content), 0600); err != nil {
				t.Fatal(err)
			}
			defer func() {
				if recover() != "PIRATE_WEATHER_KEY is required" {
					t.Error("expected missing key error")
				}
			}()
			loadConfig()
		})
	}
	if err := os.WriteFile(".env", []byte(`PIRATE_WEATHER_KEY=" dummy "`), 0600); err != nil {
		t.Fatal(err)
	}
	if loadConfig().pirateWeatherKey != "dummy" {
		t.Error("expected trimmed key")
	}
}

func TestReadProviderBodyLimit(t *testing.T) {
	if data, err := readProviderBody(strings.NewReader("123"), 3); err != nil || string(data) != "123" {
		t.Fatal("expected exact limit to succeed")
	}
	reader := strings.NewReader("123456")
	if _, err := readProviderBody(reader, 3); err == nil || reader.Len() != 2 {
		t.Fatal("expected read to stop one byte past limit")
	}
}
