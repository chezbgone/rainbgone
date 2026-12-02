package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const (
	testLabelRun  = "2026-12-02T00:00:00Z"
	testLabelTime = "2026-12-02T11:00:00Z"
)

func labelRequest(run, validTime string, points ...string) *http.Request {
	query := url.Values{"run": {run}, "time": {validTime}, "point": points}
	return httptest.NewRequest(http.MethodGet, "/temperature-map/labels?"+query.Encode(), nil)
}

func geoMetPointResponse(value float64, validTime, run string) *http.Response {
	return testResponse(http.StatusOK, fmt.Sprintf(
		`{"type":"FeatureCollection","features":[{"properties":{"value":%g,"time":%q,"dim_reference_time":%q}}]}`,
		value, validTime, run,
	))
}

func TestTemperatureLabelsReturnPartialResultsAndReuseSuccessfulSamples(t *testing.T) {
	var successful, unavailable, wrongFrame atomic.Int32
	client := &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		query := request.URL.Query()
		if request.URL.Host != "geo.meteo.gc.ca" || query.Get("REQUEST") != "GetFeatureInfo" ||
			query.Get("QUERY_LAYERS") != temperatureLayer || query.Get("CRS") != "EPSG:3857" ||
			query.Get("I") != "5" || query.Get("J") != "5" ||
			query.Get("TIME") != testLabelTime || query.Get("DIM_REFERENCE_TIME") != testLabelRun {
			t.Errorf("unexpected point lookup: %s", request.URL)
		}
		west, _, _ := strings.Cut(query.Get("BBOX"), ",")
		switch west {
		case "-10000.000":
			successful.Add(1)
			return geoMetPointResponse(0, testLabelTime, testLabelRun), nil
		case "101319.491":
			unavailable.Add(1)
			return testResponse(http.StatusServiceUnavailable, ""), nil
		default:
			wrongFrame.Add(1)
			return geoMetPointResponse(25, "2026-12-02T12:00:00Z", testLabelRun), nil
		}
	})}
	handler := temperatureLabelsHandler(newTemperatureSampler(client))

	for range 2 {
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, labelRequest(testLabelRun, testLabelTime, "10,0", "10,1", "10,2"))
		var response struct {
			Celsius []*float64 `json:"celsius"`
		}
		zero := 0.0
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil ||
			recorder.Code != http.StatusOK ||
			!reflect.DeepEqual(response.Celsius, []*float64{&zero, nil, nil}) {
			t.Fatalf("want a successful partial batch with a valid zero, got %d %s", recorder.Code, recorder.Body)
		}
	}
	if successful.Load() != 1 || unavailable.Load() != 2 || wrongFrame.Load() != 2 {
		t.Fatalf("lookup counts: successful %d, unavailable %d, wrong frame %d",
			successful.Load(), unavailable.Load(), wrongFrame.Load())
	}
}

// The sampler consults Done once it has found or started the shared lookup.
type waitingSampleContext struct {
	context.Context
	waiting chan struct{}
}

func (c waitingSampleContext) Done() <-chan struct{} {
	close(c.waiting)
	return c.Context.Done()
}

func TestTemperatureSamplerSharesConcurrentMissesAndKeysByFrame(t *testing.T) {
	var calls atomic.Int32
	started, release := make(chan struct{}), make(chan struct{})
	client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if calls.Add(1) == 1 {
			close(started)
			<-release
		}
		query := r.URL.Query()
		return geoMetPointResponse(5, query.Get("TIME"), query.Get("DIM_REFERENCE_TIME")), nil
	})}
	sampler := newTemperatureSampler(client)
	run, _ := time.Parse(time.RFC3339, testLabelRun)
	validTime, _ := time.Parse(time.RFC3339, testLabelTime)
	frame := temperatureFrame{run, validTime}
	point := temperaturePoint{47.6062, -122.3321}
	requestCtx, cancel := context.WithCancel(context.Background())
	defer cancel()
	first, second := make(chan *float64, 1), make(chan *float64, 1)
	go func() { first <- sampler.sample(requestCtx, frame, point) }()
	<-started
	secondCtx := waitingSampleContext{context.Background(), make(chan struct{})}
	go func() { second <- sampler.sample(secondCtx, frame, point) }()
	<-secondCtx.waiting
	cancel()
	if value := <-first; value != nil {
		t.Errorf("canceled visitor got %g", *value)
	}
	close(release)
	if value := <-second; value == nil || *value != 5 || calls.Load() != 1 {
		t.Fatalf("second visitor did not share the original lookup: value %v, calls %d", value, calls.Load())
	}

	now := time.Now()
	sampler.cache.now = func() time.Time { return now }
	for _, differentFrame := range []temperatureFrame{
		{run.Add(-12 * time.Hour), validTime}, {run, validTime.Add(time.Hour)},
	} {
		if value := sampler.sample(context.Background(), differentFrame, point); value == nil || *value != 5 {
			t.Fatal("new frame has no temperature")
		}
	}
	now = now.Add(temperatureLabelTTL + time.Minute)
	sampler.sample(context.Background(), frame, point)
	if calls.Load() != 4 {
		t.Fatalf("want fresh lookups for distinct and expired frames, got %d calls", calls.Load())
	}
}

func TestTemperatureLabelsRejectInvalidBatchesThroughTheRouter(t *testing.T) {
	for _, request := range []*http.Request{
		labelRequest(testLabelRun, testLabelTime),
		labelRequest("bad run", testLabelTime, "10,0"),
		labelRequest(testLabelRun, testLabelTime, "NaN,0"),
		labelRequest(testLabelRun, testLabelTime, "10,181"),
		labelRequest(testLabelRun, testLabelTime, make([]string, maxTemperatureLabelPoints+1)...),
	} {
		recorder := httptest.NewRecorder()
		NewMux().ServeHTTP(recorder, request)
		if recorder.Code != http.StatusBadRequest {
			t.Errorf("want 400 for %s, got %d", request.URL, recorder.Code)
		}
	}
}
