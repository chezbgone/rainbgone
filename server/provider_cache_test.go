package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func awaitResult[T any](t *testing.T, ch <-chan T) T {
	t.Helper()
	select {
	case value := <-ch:
		return value
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for provider or handler")
	}
	var zero T
	return zero
}

func startRequest(ctx context.Context, path string) <-chan *httptest.ResponseRecorder {
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		w := httptest.NewRecorder()
		NewMux().ServeHTTP(w, httptest.NewRequestWithContext(ctx, http.MethodGet, path, nil))
		done <- w
	}()
	return done
}

func waitForPair[T any](t *testing.T, p *providerCache[T]) {
	t.Helper()
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		p.mu.Lock()
		for _, call := range p.pending {
			if call.waiters == 2 {
				p.mu.Unlock()
				return
			}
		}
		p.mu.Unlock()
		time.Sleep(time.Millisecond)
	}
	t.Fatal("second caller did not join the first")
}

func TestForecastSharesMissesAndStartsHistoryBeforeReverseFinishes(t *testing.T) {
	var weather, history, reverse atomic.Int32
	releaseWeather := make(chan struct{})
	releaseOthers := make(chan struct{})
	block := func(calls *atomic.Int32, release chan struct{}, body string) (*http.Response, error) {
		calls.Add(1)
		select {
		case <-release:
		case <-time.After(3 * time.Second):
			return nil, context.DeadlineExceeded
		}
		return testResponse(200, body), nil
	}
	setupForecastTest(t, forecastProviders{
		forecast:       func() (*http.Response, error) { return block(&weather, releaseWeather, testForecast) },
		timeMachine:    func() (*http.Response, error) { return block(&history, releaseOthers, testForecast) },
		reverseGeocode: func() (*http.Response, error) { return block(&reverse, releaseOthers, testLocation) },
	})
	const path = "/forecast?lat=47&lng=-122"
	first := startRequest(t.Context(), path)
	second := startRequest(t.Context(), path)
	waitForPair(t, forecastCache)
	waitForPair(t, reverseGeocodeCache)
	close(releaseWeather)
	waitForPair(t, timeMachineCache)
	close(releaseOthers)
	for _, done := range []<-chan *httptest.ResponseRecorder{first, second} {
		w := awaitResult(t, done)
		if w.Code != 200 || !strings.Contains(w.Body.String(), "Test location") {
			t.Fatalf("unexpected forecast %d %s", w.Code, w.Body)
		}
	}
	if weather.Load() != 1 || history.Load() != 1 || reverse.Load() != 1 {
		t.Fatal("duplicate provider request")
	}
}

func TestSearchSharesMissSurvivesLeaderCancellationAndCachesSuccess(t *testing.T) {
	setupGeocodeTest(t)
	var calls atomic.Int32
	started := make(chan context.Context, 2)
	release := make(chan struct{})
	geocodeHTTPClient.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		calls.Add(1)
		started <- r.Context()
		select {
		case <-release:
			return testResponse(200, "["+testLocation+"]"), nil
		case <-r.Context().Done():
			return nil, r.Context().Err()
		}
	})
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	const path = "/geocode?address=Seattle"
	first := startRequest(ctx, path)
	work := awaitResult(t, started)
	second := startRequest(t.Context(), path)
	waitForPair(t, geocodeCache)
	cancel()
	awaitResult(t, first)
	if work.Err() != nil {
		t.Fatal("canceling first caller canceled shared search")
	}
	close(release)
	if awaitResult(t, second).Code != 200 || awaitResult(t, startRequest(t.Context(), path+"+")).Code != 200 || calls.Load() != 1 {
		t.Fatal("expected a shared result and a cache hit")
	}
}

func TestForecastCancellationStopsOutstandingProviders(t *testing.T) {
	setupForecastTest(t, forecastProviders{})
	started := make(chan context.Context, 2)
	transport := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		started <- r.Context()
		<-r.Context().Done()
		return nil, r.Context().Err()
	})
	forecastHTTPClient.Transport = transport
	geocodeHTTPClient.Transport = transport
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := startRequest(ctx, "/forecast?lat=47&lng=-122")
	a, b := awaitResult(t, started), awaitResult(t, started)
	cancel()
	awaitResult(t, done)
	awaitResult(t, a.Done())
	awaitResult(t, b.Done())
}

func TestNominatimLimitIncludesBothEndpointsAndQueueTime(t *testing.T) {
	setupGeocodeTest(t)
	const interval = 60 * time.Millisecond
	nominatimLimiter = newRequestLimiter(interval)
	var calls atomic.Int32
	geocodeHTTPClient.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		calls.Add(1)
		if r.URL.Path == "/search" {
			return testResponse(200, "["+testLocation+"]"), nil
		}
		return testResponse(200, testLocation), nil
	})
	start := time.Now()
	if _, err := geocode(t.Context(), "Seattle"); err != nil {
		t.Fatal(err)
	}
	if _, err := reverseGeocode(t.Context(), 47, -122); err != nil {
		t.Fatal(err)
	}
	if time.Since(start) < interval || calls.Load() != 2 {
		t.Fatal("search and reverse must share a rate limit")
	}
	nominatimLimiter.next = time.Now().Add(time.Minute)
	geocodeCache.timeout = 5 * time.Millisecond
	if _, err := geocode(t.Context(), "London"); err != context.DeadlineExceeded || calls.Load() != 2 {
		t.Fatalf("queued search exceeded deadline or reached transport: %v", err)
	}
}
