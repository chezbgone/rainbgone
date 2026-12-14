package server

import (
	"fmt"
	"log"
	"net/http"
	"time"
)

func NewMux() *http.ServeMux {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /geocode", GeocodeHandler)
	mux.HandleFunc("GET /forecast", ForecastHandler)
	mux.HandleFunc("GET /temperature-map", temperatureMapHandler)
	mux.HandleFunc("GET /temperature-map/labels", temperatureLabelsHandler(geoMetTemperatures))

	return mux
}

func newServer() *http.Server {
	return &http.Server{
		Addr:              ":8080",
		Handler:           NewMux(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		// Forecast and Time Machine can each take ten seconds in sequence.
		WriteTimeout: 30 * time.Second,
		IdleTimeout:  60 * time.Second,
	}
}

func Start() {
	appConfig = loadConfig()
	fmt.Println("Server started at http://localhost:8080")
	log.Fatal(newServer().ListenAndServe())
}
