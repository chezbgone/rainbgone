// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte';
import type {
	LayerSpecification,
	MapOptions,
	MapSourceDataEvent,
	RasterSourceSpecification
} from 'maplibre-gl';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import RadarMap from './Map.svelte';

type SourceData = Pick<MapSourceDataEvent, 'sourceId' | 'isSourceLoaded' | 'tile'>;

const { MapMock } = vi.hoisted(() => {
	class MapMock {
		static instances: MapMock[] = [];
		load?: () => Promise<void>;
		private sourceDataListener?: (event: SourceData) => void;
		private sourceErrorListeners = new Map<string, () => void>();
		addLayer = vi.fn<(layer: LayerSpecification, beforeId?: string) => void>();
		addSource = vi.fn<(id: string, source: RasterSourceSpecification) => void>();
		setPaintProperty = vi.fn();
		removeLayer = vi.fn();
		removeSource = vi.fn();
		remove = vi.fn();

		constructor(readonly options: MapOptions) {
			MapMock.instances.push(this);
		}

		once(_event: 'load', listener: () => Promise<void>) {
			this.load = listener;
		}

		on(_event: 'sourcedata', listener: (event: SourceData) => void) {
			this.sourceDataListener = listener;
			return { unsubscribe: () => (this.sourceDataListener = undefined) };
		}

		getSource(id: string) {
			return {
				on: (_event: 'error', listener: () => void) => {
					this.sourceErrorListeners.set(id, listener);
					return { unsubscribe: () => this.sourceErrorListeners.delete(id) };
				}
			};
		}

		async emitSourceData(data: Partial<SourceData> = {}) {
			this.sourceDataListener?.({
				sourceId: this.addSource.mock.lastCall![0],
				isSourceLoaded: true,
				tile: {},
				...data
			});
			await tick();
		}

		async failLoadingTiles() {
			this.sourceErrorListeners.get(this.addSource.mock.lastCall![0])?.();
			await tick();
		}
	}
	return { MapMock };
});
vi.mock('maplibre-gl', () => ({ default: { Map: MapMock } }));
vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_LIBREWXR_BASE_URL: 'https://radar.example.com' }
}));

const props = { location: { lat: 47, lng: -122 }, precipitationSoon: true, timezone: 'UTC' };
const first = { time: 1795611600, path: '/radar/first' };
const latest = { time: first.time + 600, path: '/radar/latest' };
const forecast = { time: first.time + 1200, path: '/radar/forecast' };
const host = 'https://tiles.example.com';
const temperatureTileUrl = 'https://geo.meteo.gc.ca/geomet?BBOX={bbox-epsg-3857}';

function weatherMaps(radar: object) {
	return Response.json({ host, radar });
}

beforeEach(() => {
	MapMock.instances.length = 0;
});

afterEach(() => {
	vi.useRealTimers();
});

it('starts on the latest observation and waits for tiles while playing and scrubbing', async () => {
	vi.useFakeTimers();
	vi.stubGlobal(
		'fetch',
		vi.fn().mockResolvedValue(weatherMaps({ past: [latest, first], nowcast: [forecast] }))
	);
	const view = render(RadarMap, props);
	const map = MapMock.instances[0];
	await map.load?.();
	const slider = view.getByRole('slider', { name: 'Radar timeline' }) as HTMLInputElement;
	const time = view.container.querySelector('time');
	const tileUrl = (path: string) => `${host}${path}/256/{z}/{x}/{y}/8/1_0.png`;
	const latestTile = () => map.addSource.mock.lastCall?.[1].tiles?.[0];
	expect(slider.value).toBe('1');
	expect(time?.dateTime).toBe(new Date(latest.time * 1000).toISOString());
	expect(latestTile()).toBe(tileUrl(latest.path));
	expect(map.addSource.mock.lastCall?.[1]).toMatchObject({
		maxzoom: 12,
		attribution: expect.stringContaining('LibreWXR')
	});
	expect(map.options.maxZoom).toBe(19);
	await map.emitSourceData();
	expect(view.getByText('Observed')).toBeTruthy();

	await fireEvent.click(view.getByRole('button', { name: 'Play radar' }));
	await vi.advanceTimersByTimeAsync(700);
	expect(slider.value).toBe('2');
	expect(latestTile()).toBe(tileUrl(forecast.path));
	expect(slider.getAttribute('aria-valuetext')).toContain('Forecast');
	expect(map.removeLayer).not.toHaveBeenCalled();
	await map.emitSourceData({ isSourceLoaded: false });
	await vi.advanceTimersByTimeAsync(1400);
	expect(slider.value).toBe('2');
	await map.emitSourceData();
	expect(view.getByText('Forecast')).toBeTruthy();
	expect(map.removeLayer).toHaveBeenCalledWith('librewxr-radar');

	await fireEvent.click(view.getByRole('button', { name: 'Pause radar' }));
	await vi.advanceTimersByTimeAsync(1400);
	expect(slider.value).toBe('2');
	await fireEvent.click(view.getByRole('button', { name: 'Play radar' }));
	await vi.advanceTimersByTimeAsync(700);
	expect(slider.value).toBe('0');
	expect(latestTile()).toBe(tileUrl(first.path));

	await fireEvent.input(slider, { target: { value: '1' } });
	expect(view.getByRole('button', { name: 'Play radar' })).toBeTruthy();
	expect(latestTile()).toBe(tileUrl(latest.path));
	await map.emitSourceData();
	await vi.advanceTimersByTimeAsync(10_000);
	expect(slider.value).toBe('1');
	expect(view.getByText('Observed')).toBeTruthy();
});

it.each(['a tile error', 'a tile load timeout'])(
	'keeps the last good frame visible and continues playback after %s',
	async (failure) => {
		vi.useFakeTimers();
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue(weatherMaps({ past: [first, latest], nowcast: [forecast] }))
		);
		const view = render(RadarMap, props);
		const map = MapMock.instances[0];
		await map.load?.();
		await map.emitSourceData();
		await fireEvent.click(view.getByRole('button', { name: 'Play radar' }));
		await vi.advanceTimersByTimeAsync(700);
		const slider = view.getByRole('slider', { name: 'Radar timeline' }) as HTMLInputElement;
		expect(slider.value).toBe('2');

		if (failure === 'a tile error') {
			await map.failLoadingTiles();
		} else {
			await map.emitSourceData({ tile: undefined });
			expect(view.getByText('Loading…')).toBeTruthy();
			await vi.advanceTimersByTimeAsync(10_000);
		}

		expect(view.getByText('Unavailable')).toBeTruthy();
		expect(map.removeLayer).toHaveBeenCalledExactlyOnceWith('librewxr-radar-next');
		expect(map.removeSource).toHaveBeenCalledExactlyOnceWith('librewxr-radar-next');
		expect(map.setPaintProperty).toHaveBeenCalledExactlyOnceWith(
			'librewxr-radar',
			'raster-opacity',
			0.7
		);
		await map.emitSourceData();
		expect(view.getByText('Unavailable')).toBeTruthy();

		await vi.advanceTimersByTimeAsync(700);
		expect(slider.value).toBe('0');
		await map.emitSourceData();
		expect(view.getByText('Observed')).toBeTruthy();
		expect(map.removeLayer).toHaveBeenLastCalledWith('librewxr-radar');
	}
);

it('loads the temperature overlay below the basemap outlines in dry weather', async () => {
	const fetchMock = vi.fn().mockResolvedValue(Response.json({ tileUrl: temperatureTileUrl }));
	vi.stubGlobal('fetch', fetchMock);
	const view = render(RadarMap, { ...props, precipitationSoon: false });
	const map = MapMock.instances[0];
	await map.load?.();

	expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
		'/api/temperature-map',
		expect.objectContaining({ signal: expect.any(AbortSignal) })
	);
	expect(map.options.style).toMatchObject({ name: 'temp_base' });
	expect(map.addSource).toHaveBeenCalledExactlyOnceWith('geomet-temperature', {
		type: 'raster',
		tiles: [temperatureTileUrl],
		tileSize: 256,
		maxzoom: 7,
		attribution: expect.stringContaining('Environment and Climate Change Canada')
	});
	expect(map.addLayer).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({
			id: 'geomet-temperature',
			type: 'raster',
			source: 'geomet-temperature'
		}),
		'Ocean'
	);
	expect(view.queryByRole('group', { name: 'Radar playback' })).toBeNull();
});

it('leaves the temperature basemap usable if the backend is unavailable', async () => {
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 502 })));
	render(RadarMap, { ...props, precipitationSoon: false });
	const map = MapMock.instances[0];
	await map.load?.();

	expect(map.addSource).not.toHaveBeenCalled();
	expect(map.remove).not.toHaveBeenCalled();
});

it('loads radar for a new rainy location and ignores a stale temperature request', async () => {
	let resolveOldRequest!: (response: Response) => void;
	const oldRequest = new Promise<Response>((resolve) => (resolveOldRequest = resolve));
	const fetchMock = vi
		.fn<typeof fetch>()
		.mockReturnValueOnce(oldRequest)
		.mockResolvedValueOnce(weatherMaps({ past: [latest] }));
	vi.stubGlobal('fetch', fetchMock);
	const view = render(RadarMap, { ...props, precipitationSoon: false });
	const oldMap = MapMock.instances[0];
	const oldLoad = oldMap.load?.();
	expect(fetchMock).toHaveBeenCalledWith(
		'/api/temperature-map',
		expect.objectContaining({ signal: expect.any(AbortSignal) })
	);
	expect(oldMap.options.style).toMatchObject({ name: 'temp_base' });
	await view.rerender({ location: { lat: 40, lng: -74 }, precipitationSoon: true });
	const newMap = MapMock.instances[1];
	expect(newMap.options).toMatchObject({ center: [-74, 40], style: { name: 'precip_map' } });
	expect(oldMap.remove).toHaveBeenCalledOnce();
	expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
	await newMap.load?.();
	expect(fetchMock).toHaveBeenLastCalledWith(
		'https://radar.example.com/public/weather-maps.json',
		expect.objectContaining({ signal: expect.any(AbortSignal) })
	);
	await newMap.emitSourceData();
	resolveOldRequest(Response.json({ tileUrl: temperatureTileUrl }));
	await oldLoad;

	expect(oldMap.addSource).not.toHaveBeenCalled();
	expect(newMap.addSource).toHaveBeenCalledOnce();
	expect(view.getByText('Observed')).toBeTruthy();
	expect(view.queryByRole('slider')).toBeNull();
	expect(view.queryByRole('button', { name: 'Play radar' })).toBeNull();
});

it.each([
	['missing metadata', () => Response.json({ host })],
	['empty frame lists', () => weatherMaps({ past: [], nowcast: [] })],
	['a failed response', () => new Response(null, { status: 503 })]
])('leaves the basemap usable with %s', async (_description, response) => {
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response()));
	const view = render(RadarMap, props);
	const map = MapMock.instances[0];
	await map.load?.();
	expect(map.addSource).not.toHaveBeenCalled();
	expect(map.remove).not.toHaveBeenCalled();
	expect(view.queryByRole('slider')).toBeNull();
});
