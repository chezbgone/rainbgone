package server

import (
	"encoding/json"
	"net/http"
)

// MapLibre fills in the Web Mercator bounds for each tile and requests it directly.
const temperatureTileURL = "https://geo.meteo.gc.ca/geomet?" +
	"SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&CRS=EPSG:3857&BBOX={bbox-epsg-3857}" +
	"&WIDTH=256&HEIGHT=256&LAYERS=GDPS_15km_AirTemp_2m&STYLES=&FORMAT=image/png&TRANSPARENT=TRUE"

func temperatureMapHandler(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=300")
	_ = json.NewEncoder(w).Encode(struct {
		TileURL string `json:"tileUrl"`
	}{TileURL: temperatureTileURL})
}
