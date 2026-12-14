package server

import (
	"context"
	"sync"
	"time"
)

// providerCache stores validated response bytes and shares the parsed result
// of a miss. Callers must treat shared results as read-only.
type providerCache[T any] struct {
	mu           sync.Mutex
	cache        *cache
	pending      map[string]*providerCall[T]
	ttl, timeout time.Duration
	parse        func([]byte) (T, error)
}

type providerCall[T any] struct {
	done    chan struct{}
	cancel  context.CancelFunc
	waiters int
	value   T
	err     error
}

func newProviderCache[T any](ttl, timeout time.Duration, parse func([]byte) (T, error)) *providerCache[T] {
	return &providerCache[T]{cache: newCache(), pending: make(map[string]*providerCall[T]), ttl: ttl, timeout: timeout, parse: parse}
}

func (p *providerCache[T]) get(ctx context.Context, key string, fetch func(context.Context) ([]byte, error)) (T, error) {
	var zero T
	if err := ctx.Err(); err != nil {
		return zero, err
	}
	p.mu.Lock()
	if body, ok := p.cache.Get(key); ok {
		p.mu.Unlock()
		return p.parse(body)
	}
	call := p.pending[key]
	if call == nil {
		// No individual caller owns the deadline of a shared request.
		work, cancel := context.WithTimeout(context.Background(), p.timeout)
		call = &providerCall[T]{done: make(chan struct{}), cancel: cancel}
		p.pending[key] = call
		go p.load(work, key, call, fetch)
	}
	call.waiters++
	p.mu.Unlock()

	select {
	case <-call.done:
		return call.value, call.err
	case <-ctx.Done():
		p.mu.Lock()
		call.waiters--
		if call.waiters == 0 && p.pending[key] == call {
			delete(p.pending, key)
			call.cancel()
		}
		p.mu.Unlock()
		return zero, ctx.Err()
	}
}

func (p *providerCache[T]) load(ctx context.Context, key string, call *providerCall[T], fetch func(context.Context) ([]byte, error)) {
	defer call.cancel()
	body, err := fetch(ctx)
	if err == nil {
		// A partial history can still supply usable hours alongside an error.
		call.value, err = p.parse(body)
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if ctx.Err() != nil {
		var zero T
		call.value, err = zero, ctx.Err()
	}
	call.err = err
	// A canceled call may already have been replaced by a retry.
	if p.pending[key] == call {
		if err == nil {
			p.cache.Set(key, body, p.ttl)
		}
		delete(p.pending, key)
	}
	close(call.done)
}
