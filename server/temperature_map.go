package server

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"strings"
)

const (
	geoMetURL        = "https://geo.meteo.gc.ca/geomet"
	temperatureLayer = "GDPS_15km_AirTemp_2m"
)

// MapLibre fills in the Web Mercator bounds for each tile and requests it directly.
var temperatureTileURL = geoMetURL + "?" +
	"SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&CRS=EPSG:3857&BBOX={bbox-epsg-3857}" +
	"&WIDTH=256&HEIGHT=256&LAYERS=" + temperatureLayer + "&STYLES=&FORMAT=image/png&TRANSPARENT=TRUE" +
	"&INTERPOLATION=TRUE&SLD_BODY=" + url.QueryEscape(temperatureMapStyle())

type temperatureColorStop struct {
	celsius float64
	rgb     [3]int
}

var temperaturePalette = [...]temperatureColorStop{
	{-60, [3]int{0x29, 0x36, 0x62}},
	{-40, [3]int{0x25, 0x37, 0x70}},
	{-30, [3]int{0x26, 0x50, 0x87}},
	{-20, [3]int{0x45, 0x6f, 0x9a}},
	{-10, [3]int{0x6b, 0x96, 0xad}},
	{0, [3]int{0x8a, 0xb4, 0xb8}},
	{5, [3]int{0x8d, 0xc2, 0xb5}},
	{10, [3]int{0xa2, 0xd4, 0xb6}},
	{15, [3]int{0xbf, 0xe5, 0xb6}},
	{20, [3]int{0xf6, 0xe7, 0xa6}},
	{24, [3]int{0xff, 0xcb, 0x78}},
	{27, [3]int{0xf6, 0x9b, 0x4d}},
	{30, [3]int{0xe9, 0x76, 0x39}},
	{35, [3]int{0xc8, 0x46, 0x2c}},
	{40, [3]int{0x9f, 0x29, 0x2d}},
	{55, [3]int{0x74, 0x29, 0x46}},
}

func temperatureColorAt(celsius float64) [3]int {
	lower := temperaturePalette[0]
	if celsius <= lower.celsius {
		return lower.rgb
	}
	for _, upper := range temperaturePalette[1:] {
		if celsius <= upper.celsius {
			fraction := (celsius - lower.celsius) / (upper.celsius - lower.celsius)
			var rgb [3]int
			for channel := range rgb {
				value := float64(lower.rgb[channel]) + fraction*float64(upper.rgb[channel]-lower.rgb[channel])
				rgb[channel] = int(math.RoundToEven(value))
			}
			return rgb
		}
		lower = upper
	}
	return lower.rgb
}

func temperatureMapStyle() string {
	// GeoMet classifies custom SLD colors into intervals. Use finer steps
	// where the palette changes fastest and coarser ones at the extremes.
	stops := []float64{-65, -50, -40, -36, -33, -30, -27}
	for celsius := -24.0; celsius < 5; celsius++ {
		stops = append(stops, celsius)
	}
	for celsius := 5.0; celsius <= 35; celsius += 0.5 {
		stops = append(stops, celsius)
	}
	stops = append(stops, 36, 38, 40, 45, 50, 55, 65)

	var style strings.Builder
	style.WriteString(`<StyledLayerDescriptor xmlns="http://www.opengis.net/sld" version="1.0.0"><NamedLayer><Name>`)
	style.WriteString(temperatureLayer)
	style.WriteString(`</Name><UserStyle><FeatureTypeStyle><Rule><RasterSymbolizer><ColorMap>`)
	for _, celsius := range stops {
		rgb := temperatureColorAt(celsius)
		fmt.Fprintf(&style, `<ColorMapEntry color="#%02x%02x%02x" quantity="%g"/>`, rgb[0], rgb[1], rgb[2], celsius)
	}
	style.WriteString(`</ColorMap></RasterSymbolizer></Rule></FeatureTypeStyle></UserStyle></NamedLayer></StyledLayerDescriptor>`)
	return style.String()
}

func temperatureMapHandler(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=300")
	_ = json.NewEncoder(w).Encode(struct {
		TileURL string `json:"tileUrl"`
	}{TileURL: temperatureTileURL})
}
