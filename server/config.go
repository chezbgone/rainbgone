package server

import (
	"strings"

	"github.com/joho/godotenv"
)

type config struct {
	pirateWeatherKey string
}

var appConfig config

func loadConfig() config {
	env, err := godotenv.Read()
	if err != nil {
		panic(err)
	}

	key := strings.TrimSpace(env["PIRATE_WEATHER_KEY"])
	if key == "" {
		panic("PIRATE_WEATHER_KEY is required")
	}
	return config{pirateWeatherKey: key}
}
