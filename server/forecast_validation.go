package server

import (
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"
)

// Validate the exact keys sent to Svelte. Struct decoding also accepts differently
// capitalized keys, which would be missing when read from the forwarded JSON.
func validateForecast(body []byte) error {
	var forecast map[string]any
	if err := json.Unmarshal(body, &forecast); err != nil {
		return errors.New("weather provider returned invalid JSON")
	}
	zone, _ := forecast["timezone"].(string)
	// Go also accepts system zoneinfo files which Intl cannot format.
	if zone == "" || zone == "Local" || zone == "localtime" || zone == "posixrules" ||
		strings.HasPrefix(zone, "right/") || strings.HasPrefix(zone, "posix/") {
		return errors.New("weather provider returned a system timezone")
	}
	if _, err := time.LoadLocation(zone); err != nil {
		return errors.New("weather provider returned an invalid timezone")
	}

	current, _ := forecast["currently"].(map[string]any)
	if !validTime(current["time"]) || !hasText(current["summary"]) || !hasText(current["icon"]) ||
		!hasNumbers(current, "temperature") || !validMeasurements(current) {
		return errors.New("invalid current conditions")
	}
	for _, name := range []string{"minutely", "hourly", "daily"} {
		block, _ := forecast[name].(map[string]any)
		rows, _ := block["data"].([]any)
		if !hasText(block["summary"]) || rows == nil || (name != "minutely" && len(rows) == 0) {
			return errors.New("incomplete forecast block")
		}
		var previousHour map[string]any
		for _, row := range rows {
			entry, _ := row.(map[string]any)
			switch name {
			case "minutely":
				if !validTime(entry["time"]) || !hasNumbers(entry, "precipIntensity") ||
					!optionalNumbers(entry, "precipIntensityError") {
					return errors.New("invalid minute")
				}
			case "hourly":
				if !validHour(entry, previousHour) {
					return errors.New("invalid hour")
				}
				previousHour = entry
			case "daily":
				if !validDay(entry) {
					return errors.New("invalid day")
				}
			}
		}
	}
	if forecast["alerts"] != nil {
		alerts, ok := forecast["alerts"].([]any)
		if !ok {
			return errors.New("invalid alerts")
		}
		for _, item := range alerts {
			alert, _ := item.(map[string]any)
			if !validAlert(alert) {
				return errors.New("invalid alert")
			}
		}
	}
	return nil
}

func validAlert(alert map[string]any) bool {
	if !hasText(alert["title"]) || !validTime(alert["expires"]) ||
		(alert["time"] != nil && !validTime(alert["time"])) {
		return false
	}
	for _, key := range []string{"description", "uri", "severity"} {
		if _, ok := alert[key].(string); alert[key] != nil && !ok {
			return false
		}
	}
	regions, ok := alert["regions"].([]any)
	if alert["regions"] != nil && !ok {
		return false
	}
	for _, region := range regions {
		if _, ok := region.(string); !ok {
			return false
		}
	}
	return true
}

func hasText(value any) bool {
	s, ok := value.(string)
	return ok && strings.TrimSpace(s) != ""
}

func validTime(value any) bool {
	seconds, ok := value.(float64)
	// Leave room for the closing hour synthesized by the frontend within JS Date's range.
	return ok && math.Trunc(seconds) == seconds && math.Abs(seconds) <= 8.64e12-3600
}

func hasNumbers(entry map[string]any, keys ...string) bool {
	for _, key := range keys {
		if _, ok := entry[key].(float64); !ok {
			return false
		}
	}
	return true
}

func optionalNumbers(entry map[string]any, keys ...string) bool {
	for _, key := range keys {
		if entry[key] != nil && !hasNumbers(entry, key) {
			return false
		}
	}
	return true
}

func validMeasurements(entry map[string]any) bool {
	return optionalNumbers(entry, "apparentTemperature", "windSpeed", "windBearing", "humidity",
		"dewPoint", "pressure", "uvIndex", "visibility", "precipProbability")
}

// HourLabels keys each row by timestamp, including the historical hours.
func validHour(hour, previous map[string]any) bool {
	if !validTime(hour["time"]) || (previous != nil && hour["time"].(float64) <= previous["time"].(float64)) {
		return false
	}
	return hasNumbers(hour, "temperature", "precipIntensity", "cloudCover") &&
		hasText(hour["precipType"]) && validMeasurements(hour)
}

func validDay(day map[string]any) bool {
	for _, key := range []string{"time", "temperatureMinTime", "temperatureMaxTime", "sunriseTime", "sunsetTime"} {
		if !validTime(day[key]) {
			return false
		}
	}
	return hasText(day["summary"]) && hasText(day["icon"]) && hasNumbers(day, "temperatureMin", "temperatureMax") &&
		optionalNumbers(day, "temperatureLow", "temperatureHigh", "precipAccumulation")
}
