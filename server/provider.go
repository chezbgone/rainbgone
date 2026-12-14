package server

import (
	"errors"
	"io"
)

const (
	maxForecastBytes = 4 << 20
	maxGeocodeBytes  = 256 << 10
)

func readProviderBody(body io.Reader, limit int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("provider response exceeds size limit")
	}
	return data, nil
}
