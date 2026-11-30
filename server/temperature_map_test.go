package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestTemperatureMapRoute(t *testing.T) {
	mux := NewMux()
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/temperature-map", nil))
	if response.Code != http.StatusOK || response.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("expected a JSON response with status 200, got %d %v", response.Code, response.Header())
	}
	var config struct {
		TileURL string `json:"tileUrl"`
	}
	if err := json.NewDecoder(response.Body).Decode(&config); err != nil {
		t.Fatal(err)
	}
	tile, err := url.Parse(config.TileURL)
	if err != nil {
		t.Fatal(err)
	}
	query := tile.Query()
	if tile.Scheme != "https" || tile.Host != "geo.meteo.gc.ca" ||
		query.Get("LAYERS") != "GDPS_15km_AirTemp_2m" ||
		query.Get("BBOX") != "{bbox-epsg-3857}" {
		t.Fatalf("expected a direct GeoMet temperature tile template, got %q", config.TileURL)
	}
}
