// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import WeatherMap from './Map.svelte';
import {
	capabilities,
	currentForecast,
	first,
	forecast,
	host,
	lastForecast,
	latest,
	mockMapFetch,
	nextForecast,
	temperatureMapResponse,
	temperatureTileUrl,
	timedTileUrl,
	waitForAbort,
	weatherMaps
} from './map-test-fixtures';
import { MapMock } from './maplibre.mock';

vi.mock('maplibre-gl', async () => ({
	default: { Map: (await import('./maplibre.mock')).MapMock }
}));
vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_LIBREWXR_BASE_URL: 'https://radar.example.com' }
}));

const defaultProps = { location: { lat: 47, lng: -122 }, precipitationSoon: true, timezone: 'UTC' };

function renderMap(props: Partial<typeof defaultProps> = {}) {
	const view = render(WeatherMap, { ...defaultProps, ...props });
	const map = MapMock.instances.at(-1)!;
	const layer = view.getByRole('combobox', { name: 'Map layer' }) as HTMLSelectElement;
	return {
		view,
		map,
		layer,
		previous: view.getByRole('button', { name: 'Previous interval' }) as HTMLButtonElement,
		next: view.getByRole('button', { name: 'Next interval' }) as HTMLButtonElement,
		selectLayer: (value: 'Radar' | 'Temperature') => fireEvent.change(layer, { target: { value } }),
		time: () => view.container.querySelector('time'),
		stagedTiles: () => map.addSource.mock.lastCall?.[1].tiles
	};
}

function radarTime(frame: { time: number }) {
	return new Date(frame.time * 1000).toISOString();
}

beforeEach(() => {
	MapMock.instances.length = 0;
});

afterEach(() => {
	vi.useRealTimers();
});

it('starts on the newest radar observation and steps one interval in either direction', async () => {
	mockMapFetch().mockResolvedValue(weatherMaps({ past: [latest, first], nowcast: [forecast] }));
	const { view, map, previous, next, time, stagedTiles } = renderMap();
	await map.loadStyle();
	const tileUrl = (path: string) => `${host}${path}/256/{z}/{x}/{y}/8/1_0.png`;
	expect(time()).toBeNull();
	expect(view.getByText('Loading map data').classList.contains('sr-only')).toBe(true);
	expect(stagedTiles()).toEqual([tileUrl(latest.path)]);
	expect(map.addSource.mock.lastCall?.[1]).toMatchObject({
		maxzoom: 12,
		attribution: expect.stringContaining('LibreWXR')
	});
	expect(map.options.maxZoom).toBe(19);
	await map.emitSourceData();
	expect(time()?.dateTime).toBe(radarTime(latest));
	expect(view.queryByText('Observed')).toBeNull();

	await fireEvent.click(next);
	expect(stagedTiles()).toEqual([tileUrl(forecast.path)]);
	expect(next.disabled).toBe(true);
	await map.emitSourceData({ isSourceLoaded: false });
	expect(time()?.dateTime).toBe(radarTime(latest));
	expect(view.getByText('Loading map data').classList.contains('sr-only')).toBe(true);
	expect(map.removeLayer).not.toHaveBeenCalled();
	await map.emitSourceData();
	expect(time()?.dateTime).toBe(radarTime(forecast));
	expect(view.queryByText('Loading map data')).toBeNull();
	expect(view.queryByText('Forecast')).toBeNull();
	expect(map.removeLayer).toHaveBeenCalledWith('librewxr-radar');

	await fireEvent.click(previous);
	expect(stagedTiles()).toEqual([tileUrl(latest.path)]);
	await map.emitSourceData();
	await fireEvent.click(previous);
	expect(stagedTiles()).toEqual([tileUrl(first.path)]);
	await map.emitSourceData();
	expect(previous.disabled).toBe(true);
	expect(time()?.dateTime).toBe(radarTime(first));
});

it.each([
	['a tile error', (map: MapMock) => map.failLoadingTiles()],
	['a tile load timeout', () => vi.advanceTimersByTimeAsync(10_000)]
] as const)(
	'keeps the last radar frame visible and lets users step past %s',
	async (_failure, failFrame) => {
		vi.useFakeTimers();
		const later = { time: forecast.time + 600, path: '/radar/later' };
		mockMapFetch().mockResolvedValue(weatherMaps({ past: [latest], nowcast: [forecast, later] }));
		const { view, map, next, time, stagedTiles } = renderMap();
		await map.loadStyle();
		await map.emitSourceData();
		await fireEvent.click(next);
		await failFrame(map);

		expect(view.getByText('Frame unavailable')).toBeTruthy();
		expect(view.queryByText('Loading map data')).toBeNull();
		expect(time()?.dateTime).toBe(radarTime(latest));
		expect(map.removeLayer).toHaveBeenCalledExactlyOnceWith('librewxr-radar-next');
		expect(map.removeSource).toHaveBeenCalledExactlyOnceWith('librewxr-radar-next');
		expect(map.setPaintProperty).toHaveBeenCalledExactlyOnceWith(
			'librewxr-radar',
			'raster-opacity',
			0.7
		);
		await fireEvent.click(next);
		expect(stagedTiles()?.[0]).toContain(later.path);
		await map.emitSourceData();
		expect(time()?.dateTime).toBe(radarTime(later));
	}
);

it('loads a pinned temperature forecast under the basemap outlines and steps through the next 24 hours', async () => {
	mockMapFetch()
		.mockResolvedValueOnce(temperatureMapResponse())
		.mockResolvedValueOnce(capabilities(`${currentForecast},${nextForecast},${lastForecast}`));
	const { map, layer, previous, next, time, stagedTiles } = renderMap({
		precipitationSoon: false,
		timezone: 'America/Los_Angeles'
	});
	await map.loadStyle();

	expect(map.setStyle.mock.lastCall?.[0]).toMatchObject({ name: 'temp_base' });
	expect(layer.value).toBe('Temperature');
	expect(map.addSource).toHaveBeenCalledExactlyOnceWith('geomet-temperature', {
		type: 'raster',
		tiles: [timedTileUrl(currentForecast)],
		tileSize: 256,
		maxzoom: 10,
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

	await map.emitSourceData();
	expect(time()?.dateTime).toBe(new Date(currentForecast).toISOString());
	expect(time()?.textContent?.trim()).toBe(
		new Date(currentForecast).toLocaleString(undefined, {
			timeZone: 'America/Los_Angeles',
			weekday: 'short',
			hour: 'numeric',
			minute: '2-digit'
		})
	);
	expect(previous.disabled).toBe(true);

	await fireEvent.click(next);
	expect(stagedTiles()).toEqual([timedTileUrl(nextForecast)]);
	expect(time()?.dateTime).toBe(new Date(currentForecast).toISOString());
	await map.emitSourceData();
	expect(time()?.dateTime).toBe(new Date(nextForecast).toISOString());
	await fireEvent.click(next);
	expect(stagedTiles()).toEqual([timedTileUrl(lastForecast)]);
	await map.emitSourceData();
	expect(next.disabled).toBe(true);
	await fireEvent.click(previous);
	expect(stagedTiles()).toEqual([timedTileUrl(nextForecast)]);
});

it('falls back to the current temperature map if forecast times are unavailable', async () => {
	mockMapFetch()
		.mockResolvedValueOnce(temperatureMapResponse())
		.mockResolvedValueOnce(new Response(null, { status: 503 }));
	const { view, map, previous, next, stagedTiles } = renderMap({ precipitationSoon: false });
	await map.loadStyle();
	expect(stagedTiles()).toEqual([temperatureTileUrl]);
	await map.emitSourceData();
	expect(view.getByText('Current')).toBeTruthy();
	expect(previous.disabled).toBe(true);
	expect(next.disabled).toBe(true);
});

it('cancels a pending GeoMet capabilities request when switching to Radar', async () => {
	vi.useFakeTimers();
	const fetchMock = mockMapFetch()
		.mockResolvedValueOnce(temperatureMapResponse())
		.mockImplementationOnce((_url, init) => waitForAbort(init!.signal!))
		.mockResolvedValueOnce(weatherMaps({ past: [latest] }));
	const { map, selectLayer, time } = renderMap({ precipitationSoon: false });
	const temperatureLoad = map.loadStyle();
	await vi.advanceTimersByTimeAsync(0);
	await selectLayer('Radar');
	expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(true);
	await temperatureLoad;
	await vi.advanceTimersByTimeAsync(0);
	expect(map.addSource.mock.calls.map(([id]) => id)).toEqual(['librewxr-radar']);
	await map.emitSourceData();
	expect(time()?.dateTime).toBe(radarTime(latest));
});

it('leaves the temperature basemap usable if the backend is unavailable', async () => {
	mockMapFetch().mockResolvedValue(new Response(null, { status: 502 }));
	const { view, map } = renderMap({ precipitationSoon: false });
	await map.loadStyle();

	expect(view.getByText('Unavailable')).toBeTruthy();
	expect(map.addSource).not.toHaveBeenCalled();
	expect(map.remove).not.toHaveBeenCalled();
});

it('loads radar for a new rainy location and ignores a stale temperature request', async () => {
	let resolveOldRequest!: (response: Response) => void;
	const oldRequest = new Promise<Response>((resolve) => (resolveOldRequest = resolve));
	const fetchMock = mockMapFetch()
		.mockReturnValueOnce(oldRequest)
		.mockResolvedValueOnce(weatherMaps({ past: [latest] }));
	const { view, map: oldMap, time } = renderMap({ precipitationSoon: false });
	const oldLoad = oldMap.loadStyle();
	expect(fetchMock).toHaveBeenCalledWith(
		'/api/temperature-map',
		expect.objectContaining({ signal: expect.any(AbortSignal) })
	);
	expect(oldMap.setStyle.mock.lastCall?.[0]).toMatchObject({ name: 'temp_base' });
	await view.rerender({ location: { lat: 40, lng: -74 }, precipitationSoon: true });
	const newMap = MapMock.instances[1];
	expect(newMap.options.center).toEqual([-74, 40]);
	expect(newMap.setStyle.mock.lastCall?.[0]).toMatchObject({ name: 'precip_map' });
	expect(oldMap.remove).toHaveBeenCalledOnce();
	expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
	await newMap.loadStyle();
	expect(fetchMock).toHaveBeenLastCalledWith(
		'https://radar.example.com/public/weather-maps.json',
		expect.objectContaining({ signal: expect.any(AbortSignal) })
	);
	await newMap.emitSourceData();
	resolveOldRequest(temperatureMapResponse());
	await oldLoad;

	expect(fetchMock).toHaveBeenCalledTimes(2);
	expect(oldMap.addSource).not.toHaveBeenCalled();
	expect(newMap.addSource).toHaveBeenCalledOnce();
	expect(time()?.dateTime).toBe(radarTime(latest));
});

it('switches via the dropdown in the same map and discards stale metadata and tile loads', async () => {
	vi.useFakeTimers();
	let resolveFirstRadar!: (response: Response) => void;
	const fetchMock = mockMapFetch()
		.mockReturnValueOnce(new Promise((resolve) => (resolveFirstRadar = resolve)))
		.mockResolvedValueOnce(temperatureMapResponse())
		.mockResolvedValueOnce(capabilities(`${currentForecast},${nextForecast}`))
		.mockResolvedValueOnce(weatherMaps({ past: [first, latest] }))
		.mockImplementationOnce((_url, init) => waitForAbort(init!.signal!));
	const { view, map, layer, previous, selectLayer, time } = renderMap();
	const firstRadarLoad = map.loadStyle();

	expect(layer.value).toBe('Radar');
	await selectLayer('Temperature');
	expect(layer.value).toBe('Temperature');
	expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
	expect(map.setStyle).toHaveBeenCalledOnce();
	await vi.advanceTimersByTimeAsync(0);
	resolveFirstRadar(weatherMaps({ past: [first] }));
	await firstRadarLoad;
	expect(map.addSource.mock.calls.map(([id]) => id)).toEqual(['geomet-temperature']);
	expect(view.getByRole('group', { name: 'Temperature timeline' })).toBeTruthy();
	await map.emitSourceData();
	expect(map.setStyle.mock.lastCall?.[0]).toMatchObject({ name: 'temp_base' });

	await selectLayer('Radar');
	await vi.advanceTimersByTimeAsync(0);
	expect(map.removeLayer).not.toHaveBeenCalled();
	await map.emitSourceData();
	expect(map.removeLayer).toHaveBeenCalledWith('geomet-temperature');
	expect(map.setStyle.mock.lastCall?.[0]).toMatchObject({ name: 'precip_map' });
	await fireEvent.click(previous);
	expect(map.addSource.mock.lastCall?.[0]).toBe('librewxr-radar-next');
	await selectLayer('Temperature');
	await vi.advanceTimersByTimeAsync(10_000);
	expect(map.removeLayer.mock.calls.filter(([id]) => id === 'librewxr-radar-next')).toHaveLength(1);
	expect(layer.value).toBe('Radar');
	expect(view.getByRole('group', { name: 'Radar timeline' })).toBeTruthy();
	expect(time()?.dateTime).toBe(radarTime(latest));
	expect(view.getByText('Temperature unavailable')).toBeTruthy();
	expect(view.queryByText('Loading Temperature')).toBeNull();
	expect(fetchMock).toHaveBeenCalledTimes(5);
	expect(fetchMock.mock.calls[4][1]?.signal?.aborted).toBe(true);
	expect(MapMock.instances).toHaveLength(1);
	expect(map.remove).not.toHaveBeenCalled();
});

async function startTemperatureSwitch() {
	vi.useFakeTimers();
	let resolveMetadata!: (response: Response) => void;
	const fetchMock = mockMapFetch()
		.mockResolvedValueOnce(weatherMaps({ past: [first, latest] }))
		.mockResolvedValueOnce(temperatureMapResponse())
		.mockReturnValueOnce(new Promise((resolve) => (resolveMetadata = resolve)));
	const mapView = renderMap();
	await mapView.map.loadStyle();
	await mapView.map.emitSourceData();
	await mapView.selectLayer('Temperature');
	await vi.advanceTimersByTimeAsync(0);
	return { ...mapView, fetchMock, resolveMetadata };
}

it('keeps radar visible until temperature metadata and tiles are ready', async () => {
	const { view, map, previous, time, resolveMetadata } = await startTemperatureSwitch();
	expect(time()?.dateTime).toBe(radarTime(latest));
	expect(view.getByRole('status').textContent?.trim()).toBe('Loading Temperature');
	expect(view.queryByText('Loading map data')).toBeNull();
	expect(view.getByRole('group', { name: 'Radar timeline' })).toBeTruthy();
	expect(previous.disabled).toBe(true);
	expect(map.addSource).toHaveBeenCalledOnce();

	resolveMetadata(capabilities(currentForecast));
	await vi.advanceTimersByTimeAsync(0);
	await map.emitSourceData({ isSourceLoaded: false });
	expect(time()?.dateTime).toBe(radarTime(latest));
	expect(map.setStyle).toHaveBeenCalledOnce();
	expect(map.removeSource).not.toHaveBeenCalled();

	await map.emitSourceData();
	expect(time()?.dateTime).toBe(new Date(currentForecast).toISOString());
	expect(view.getByRole('group', { name: 'Temperature timeline' })).toBeTruthy();
	expect(view.queryByText('Loading Temperature')).toBeNull();
	expect(map.removeSource).toHaveBeenCalledExactlyOnceWith('librewxr-radar');
	expect(map.setStyle.mock.lastCall?.[0].name).toBe('temp_base');
});

it('returns to the radar timeline after a temperature tile failure and lets users retry', async () => {
	const { view, map, layer, previous, selectLayer, time, fetchMock, resolveMetadata } =
		await startTemperatureSwitch();
	resolveMetadata(capabilities(currentForecast));
	await vi.advanceTimersByTimeAsync(0);
	await map.emitSourceData({ isSourceLoaded: false });
	await map.failLoadingTiles();

	expect(layer.value).toBe('Radar');
	expect(view.getByText('Temperature unavailable')).toBeTruthy();
	expect(view.queryByText('Loading Temperature')).toBeNull();
	expect(time()?.dateTime).toBe(radarTime(latest));
	expect(map.removeSource).toHaveBeenCalledExactlyOnceWith('geomet-temperature');
	expect(previous.disabled).toBe(false);
	await fireEvent.click(previous);
	await map.emitSourceData();
	expect(time()?.dateTime).toBe(radarTime(first));

	fetchMock
		.mockResolvedValueOnce(temperatureMapResponse())
		.mockResolvedValueOnce(capabilities(currentForecast));
	await selectLayer('Temperature');
	await vi.advanceTimersByTimeAsync(0);
	await map.emitSourceData();
	expect(layer.value).toBe('Temperature');
	expect(time()?.dateTime).toBe(new Date(currentForecast).toISOString());
	expect(view.queryByText('Temperature unavailable')).toBeNull();
});
