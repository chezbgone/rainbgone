// @vitest-environment jsdom
import { render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import LazyMap from './LazyMap.svelte';

const props = { location: { lat: 47, lng: -122 }, precipitationSoon: true, timezone: 'UTC' };

function mockMap() {
	const mount = vi.fn(() => ({}));
	const imported = vi.fn(() => ({ default: mount }));
	vi.doMock('./Map.svelte', imported);
	return { imported, mount };
}

function mockObserver() {
	const observe = vi.fn();
	const disconnect = vi.fn();
	let notify: (isIntersecting: boolean) => void;
	vi.stubGlobal(
		'IntersectionObserver',
		class {
			observe = observe;
			disconnect = disconnect;

			constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
				expect(options.rootMargin).toBe('300px 0px');
				notify = (isIntersecting) =>
					callback(
						[{ isIntersecting } as IntersectionObserverEntry],
						this as unknown as IntersectionObserver
					);
			}
		}
	);
	return { observe, disconnect, notify: (visible: boolean) => notify(visible) };
}

afterEach(() => {
	vi.doUnmock('./Map.svelte');
});

it('defers the map import until near the viewport and mounts once with current props', async () => {
	const { imported, mount } = mockMap();
	const observer = mockObserver();
	const view = render(LazyMap, props);
	expect(observer.observe).toHaveBeenCalledWith(view.container.firstElementChild);
	observer.notify(false);
	const updated = { ...props, precipitationSoon: false, timezone: 'America/Los_Angeles' };
	await view.rerender(updated);
	await vi.dynamicImportSettled();
	expect(imported).not.toHaveBeenCalled();
	expect(mount).not.toHaveBeenCalled();

	observer.notify(true);
	observer.notify(true);
	expect(observer.disconnect).toHaveBeenCalled();
	await vi.waitFor(() => expect(mount).toHaveBeenCalledOnce());
	expect(imported).toHaveBeenCalledOnce();
	expect(mount).toHaveBeenCalledWith(expect.anything(), expect.objectContaining(updated));

	observer.notify(false);
	await tick();
	observer.notify(true);
	await vi.dynamicImportSettled();
	expect(mount).toHaveBeenCalledOnce();
});

it('ignores queued intersections after teardown', async () => {
	const { imported } = mockMap();
	const observer = mockObserver();
	const view = render(LazyMap, props);
	view.unmount();
	expect(observer.disconnect).toHaveBeenCalled();
	observer.notify(true);
	await vi.dynamicImportSettled();
	expect(imported).not.toHaveBeenCalled();
});

it('does not mount when torn down during import', async () => {
	const { imported, mount } = mockMap();
	const observer = mockObserver();
	const view = render(LazyMap, props);
	observer.notify(true);
	view.unmount();
	await vi.waitFor(() => expect(imported).toHaveBeenCalledOnce());
	await vi.dynamicImportSettled();
	expect(mount).not.toHaveBeenCalled();
});

it('loads on mount without IntersectionObserver', async () => {
	vi.stubGlobal('IntersectionObserver', undefined);
	const { mount } = mockMap();
	render(LazyMap, props);
	await vi.waitFor(() => expect(mount).toHaveBeenCalledOnce());
});
