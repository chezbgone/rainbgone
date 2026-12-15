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
func parseForecast(body []byte) (*forecastData, error) {
	var forecast map[string]any
	if err := json.Unmarshal(body, &forecast); err != nil {
		return nil, errors.New("weather provider returned invalid JSON")
	}
	zone, _ := forecast["timezone"].(string)
	// Go also accepts system zoneinfo files which Intl cannot format.
	if zone == "" || zone == "Local" || zone == "localtime" || zone == "posixrules" ||
		strings.HasPrefix(zone, "right/") || strings.HasPrefix(zone, "posix/") {
		return nil, errors.New("weather provider returned a system timezone")
	}
	location, err := time.LoadLocation(zone)
	if err != nil {
		return nil, errors.New("weather provider returned an invalid timezone")
	}

	current, _ := forecast["currently"].(map[string]any)
	if !validTime(current["time"]) || !hasText(current["summary"]) || !hasText(current["icon"]) ||
		!hasNumbers(current, "temperature") || !validMeasurements(current) {
		return nil, errors.New("invalid current conditions")
	}
	minutes := forecastRows(forecast["minutely"])
	hourly := forecastRows(forecast["hourly"])
	days := forecastRows(forecast["daily"])
	if minutes == nil || len(hourly) == 0 || len(days) == 0 {
		return nil, errors.New("incomplete forecast block")
	}
	for _, row := range minutes {
		entry, _ := row.(map[string]any)
		if !validTime(entry["time"]) || !hasNumbers(entry, "precipIntensity") ||
			!optionalNumbers(entry, "precipIntensityError") {
			return nil, errors.New("invalid minute")
		}
	}
	hours := parseHours(hourly)
	if len(hours) != len(hourly) {
		return nil, errors.New("invalid hour")
	}
	for _, row := range days {
		entry, _ := row.(map[string]any)
		if !validDay(entry) {
			return nil, errors.New("invalid day")
		}
	}
	if forecast["alerts"] != nil {
		alerts, ok := forecast["alerts"].([]any)
		if !ok {
			return nil, errors.New("invalid alerts")
		}
		for _, item := range alerts {
			alert, _ := item.(map[string]any)
			if !validAlert(alert) {
				return nil, errors.New("invalid alert")
			}
		}
	}
	return &forecastData{fields: forecast, location: location, hours: hours}, nil
}

func forecastRows(value any) []any {
	block, _ := value.(map[string]any)
	if !hasText(block["summary"]) {
		return nil
	}
	rows, _ := block["data"].([]any)
	return rows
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

// HourLabels keys rows by timestamp. Keep increasing, valid hours so
// history can recover partial data while the forecast requires every row.
func parseHours(rows []any) []forecastHour {
	hours := make([]forecastHour, 0, len(rows))
	for _, row := range rows {
		hour, _ := row.(map[string]any)
		if !validTime(hour["time"]) || !hasNumbers(hour, "temperature", "precipIntensity", "cloudCover") ||
			!hasText(hour["precipType"]) || !validMeasurements(hour) {
			continue
		}
		timestamp := int64(hour["time"].(float64))
		if len(hours) > 0 && timestamp <= hours[len(hours)-1].timestamp {
			continue
		}
		hours = append(hours, forecastHour{timestamp: timestamp, fields: hour})
	}
	return hours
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
