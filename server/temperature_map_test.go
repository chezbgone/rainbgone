package server

import (
	"encoding/json"
	"encoding/xml"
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
		t.Fatalf("unexpected GeoMet tile template: endpoint %s://%s, layers %q, bounds %q", tile.Scheme, tile.Host, query.Get("LAYERS"), query.Get("BBOX"))
	}
	if query.Get("INTERPOLATION") != "TRUE" {
		t.Fatalf("expected GeoMet interpolation to be enabled, got %q", query.Get("INTERPOLATION"))
	}
	var style struct {
		Layer string `xml:"NamedLayer>Name"`
		Stops []struct {
			Celsius float64 `xml:"quantity,attr"`
			Color   string  `xml:"color,attr"`
		} `xml:"NamedLayer>UserStyle>FeatureTypeStyle>Rule>RasterSymbolizer>ColorMap>ColorMapEntry"`
	}
	if err := xml.Unmarshal([]byte(query.Get("SLD_BODY")), &style); err != nil {
		t.Fatalf("invalid GeoMet style: %v", err)
	}
	if style.Layer != query.Get("LAYERS") || len(style.Stops) != 104 {
		t.Fatalf("expected 104 color stops for the GeoMet temperature layer, got %d for %q", len(style.Stops), style.Layer)
	}
	colors := make(map[float64]string, len(style.Stops))
	for i, stop := range style.Stops {
		if i > 0 && stop.Celsius <= style.Stops[i-1].Celsius {
			t.Fatalf("temperature color stops are out of order at %g°C", stop.Celsius)
		}
		colors[stop.Celsius] = stop.Color
	}
	for celsius, want := range map[float64]string{-65: "#293662", -5: "#7aa5b2", 0: "#8ab4b8", 5.5: "#8fc4b5", 27: "#f69b4d", 65: "#742946"} {
		if got := colors[celsius]; got != want {
			t.Errorf("color at %g°C = %q, want %q", celsius, got, want)
		}
	}
}
