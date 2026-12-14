// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte';
import type { Feature, Point } from 'geojson';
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
	referenceTime,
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
		stagedTiles: () => map.latestRasterSource()?.[1].tiles
	};
}

function radarTime(frame: { time: number }) {
	return new Date(frame.time * 1000).toISOString();
}

function place(
	name: string,
	rank: number,
	coordinates: [number, number],
	id?: number
): Feature<Point> {
	return {
		type: 'Feature',
		id,
		geometry: { type: 'Point', coordinates },
		properties: { name, rank, class: 'city' }
	};
}

function cityValues(map: MapMock) {
	const data = map.geojsonSources.get('temperature-city-values')?.data;
	if (typeof data !== 'object' || data.type !== 'FeatureCollection') return [];
	return data.features.map((feature) => feature.properties?.label);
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
	const fetchMock = mockMapFetch()
		.mockResolvedValueOnce(temperatureMapResponse())
		.mockResolvedValueOnce(new Response(null, { status: 503 }));
	const { view, map, previous, next, stagedTiles } = renderMap({ precipitationSoon: false });
	map.queryRenderedFeatures.mockReturnValue([place('Seattle', 2, [-122.33, 47.6])]);
	await map.loadStyle();
	await map.emitRender();
	await map.emitIdle();
	expect(stagedTiles()).toEqual([temperatureTileUrl]);
	await map.emitSourceData();
	expect(view.getByText('Current')).toBeTruthy();
	expect(previous.disabled).toBe(true);
	expect(next.disabled).toBe(true);
	expect(map.getLayer('temperature-city-names')).toMatchObject({
		source: 'v3-openmaptiles',
		'source-layer': 'place',
		layout: { 'text-field': ['get', 'name'] }
	});
	expect(cityValues(map)).toEqual([]);
	expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('keeps the name layer in place and shows only the displayed frame’s temperatures during rapid steps', async () => {
	let finishMiddle!: (response: Response) => void;
	let finishLast!: (response: Response) => void;
	const middleResponse = new Promise<Response>((resolve) => (finishMiddle = resolve));
	const lastResponse = new Promise<Response>((resolve) => (finishLast = resolve));
	const fetchMock = mockMapFetch()
		.mockResolvedValueOnce(temperatureMapResponse())
		.mockResolvedValueOnce(capabilities(`${currentForecast},${nextForecast},${lastForecast}`))
		.mockResolvedValueOnce(Response.json({ celsius: [10, null] }))
		.mockReturnValueOnce(middleResponse)
		.mockReturnValueOnce(lastResponse);
	const { map, previous, next, time } = renderMap({ precipitationSoon: false });
	map.queryRenderedFeatures.mockReturnValue([
		place('Seattle', 2, [-122.33, 47.6]),
		place('Port Angeles', 15, [-123.43, 48.12]),
		place('Seattle', 2, [-122.33, 47.6])
	]);
	await map.loadStyle();
	await map.emitRender();
	await map.emitIdle();
	const names = map.getLayer('temperature-city-names');
	expect(cityValues(map)).toEqual([]);
	const firstQuery = new URL(String(fetchMock.mock.calls[2][0]), 'http://localhost').searchParams;
	expect(firstQuery.get('run')).toBe(referenceTime);
	expect(firstQuery.get('time')).toBe(new Date(currentForecast).toISOString());
	expect(firstQuery.getAll('point')).toEqual(['47.6000,-122.3300', '48.1200,-123.4300']);

	await map.emitSourceData();
	await vi.waitFor(() => expect(cityValues(map)).toEqual(['50°']));
	await fireEvent.click(next);
	expect(cityValues(map)).toEqual(['50°']);
	await fireEvent.click(next);
	expect(fetchMock.mock.calls[3][1]?.signal?.aborted).toBe(true);
	expect(time()?.dateTime).toBe(new Date(currentForecast).toISOString());
	expect(cityValues(map)).toEqual(['50°']);
	await map.emitSourceData();
	expect(time()?.dateTime).toBe(new Date(lastForecast).toISOString());
	expect(cityValues(map)).toEqual([]);

	finishMiddle(Response.json({ celsius: [99, 99] }));
	await Promise.resolve();
	expect(cityValues(map)).toEqual([]);
	finishLast(Response.json({ celsius: [20, 0] }));
	await vi.waitFor(() => expect(cityValues(map)).toEqual(['68°', '32°']));
	expect(map.getLayer('temperature-city-names')).toBe(names);

	// With both values cached, returning to these cities after panning needs no fetch.
	map.startMove();
	map.queryRenderedFeatures.mockReturnValue([place('Seattle', 2, [-122.33, 47.6])]);
	await map.emitIdle();
	expect(cityValues(map)).toEqual(['68°']);
	map.startMove();
	map.queryRenderedFeatures.mockReturnValue([
		place('Seattle', 2, [-122.33, 47.6]),
		place('Port Angeles', 15, [-123.43, 48.12])
	]);
	await map.emitIdle();
	expect(cityValues(map)).toEqual(['68°', '32°']);
	expect(fetchMock).toHaveBeenCalledTimes(5);

	// The failed city can retry independently when we return to the first hour.
	fetchMock.mockResolvedValueOnce(Response.json({ celsius: [null, null] }));
	fetchMock.mockResolvedValueOnce(Response.json({ celsius: [5] }));
	await fireEvent.click(previous);
	await fireEvent.click(previous);
	await map.emitSourceData();
	expect(time()?.dateTime).toBe(new Date(currentForecast).toISOString());
	await vi.waitFor(() => expect(cityValues(map)).toEqual(['50°', '41°']));
	const revisitQuery = new URL(String(fetchMock.mock.calls.at(-1)?.[0]), 'http://localhost')
		.searchParams;
	expect(revisitQuery.getAll('point')).toEqual(['48.1200,-123.4300']);
});

it('requests every rendered city in batches and only fetches newly visible cities after a pan', async () => {
	const fetchMock = mockMapFetch()
		.mockResolvedValueOnce(temperatureMapResponse())
		.mockResolvedValueOnce(capabilities(currentForecast))
		.mockImplementation((url) => {
			const points = new URL(String(url), 'http://localhost').searchParams.getAll('point');
			return Promise.resolve(Response.json({ celsius: points.map(() => 0) }));
		});
	const { map } = renderMap({ precipitationSoon: false });
	const visible = Array.from({ length: 15 }, (_, index) =>
		place(`City ${index}`, index + 1, [-122, 47 + index * 0.1])
	);
	map.queryRenderedFeatures.mockReturnValue(visible);
	await map.loadStyle();
	await map.emitRender();
	await map.emitIdle();
	await map.emitSourceData();
	await vi.waitFor(() => expect(cityValues(map)).toEqual(Array<string>(15).fill('32°')));
	expect(map.queryRenderedFeatures).toHaveBeenCalledWith({ layers: ['temperature-city-names'] });
	const requested = () =>
		fetchMock.mock.calls
			.slice(2)
			.map(([url]) => new URL(String(url), 'http://localhost').searchParams.getAll('point'));
	expect(requested().map((points) => points.length)).toEqual([12, 3]);
	const nameLayer = map.getLayer('temperature-city-names');

	map.startMove();
	map.queryRenderedFeatures.mockReturnValue([
		...visible.slice(1),
		place('New city', 16, [-121, 49])
	]);
	await map.emitRender();
	expect(requested()).toHaveLength(2);
	expect(map.setFeatureState).toHaveBeenCalledWith(
		{ source: 'temperature-city-values', id: '47.0000,-122.0000' },
		{ hidden: true }
	);
	expect(cityValues(map)).toEqual(Array<string>(14).fill('32°'));

	// A render can still have old collision results while the camera and tiles settle.
	map.queryRenderedFeatures.mockReturnValue([...visible, place('Stale placement', 16, [-120, 49])]);
	await map.emitRender();
	expect(requested()).toHaveLength(2);
	map.queryRenderedFeatures.mockReturnValue([
		...visible.slice(1),
		place('New city', 16, [-121, 49])
	]);
	await map.emitIdle();
	await vi.waitFor(() => expect(cityValues(map)).toEqual(Array<string>(15).fill('32°')));
	expect(requested()[2]).toEqual(['49.0000,-121.0000']);
	expect(requested()).toHaveLength(3);
	expect(map.getLayer('temperature-city-names')).toBe(nameLayer);
});

it('keeps cached temperatures visible when zooming changes a city’s tile coordinates', async () => {
	let finishNewCity!: (response: Response) => void;
	const newCityResponse = new Promise<Response>((resolve) => (finishNewCity = resolve));
	const fetchMock = mockMapFetch()
		.mockResolvedValueOnce(temperatureMapResponse())
		.mockResolvedValueOnce(capabilities(currentForecast))
		.mockResolvedValueOnce(Response.json({ celsius: [10] }))
		.mockReturnValueOnce(newCityResponse);
	const { map } = renderMap({ precipitationSoon: false });
	const seattle = place('Seattle', 3, [-122.33001708984375, 47.60338525714934], 295469401);
	const zoomedSeattle = place('Seattle', 3, [-122.33001708984375, 47.60384823184626], 295469401);

	map.queryRenderedFeatures.mockReturnValue([seattle]);
	await map.loadStyle();
	await map.emitRender();
	await map.emitIdle();
	await map.emitSourceData();
	await vi.waitFor(() => expect(cityValues(map)).toEqual(['50°']));

	map.startMove();
	map.queryRenderedFeatures.mockReturnValue([
		zoomedSeattle,
		place('Tacoma', 8, [-122.44, 47.25], 12)
	]);
	await map.emitRender();
	expect(cityValues(map)).toEqual(['50°']);
	expect(map.geojsonSources.get('temperature-city-values')?.data).toMatchObject({
		features: [{ geometry: zoomedSeattle.geometry }]
	});
	expect(map.setFeatureState).not.toHaveBeenCalled();
	await map.emitIdle();
	const newQuery = new URL(String(fetchMock.mock.calls[3][0]), 'http://localhost').searchParams;
	expect(newQuery.getAll('point')).toEqual(['47.2500,-122.4400']);
	expect(cityValues(map)).toEqual(['50°']);

	finishNewCity(Response.json({ celsius: [5] }));
	await vi.waitFor(() => expect(cityValues(map)).toEqual(['50°', '41°']));

	map.startMove();
	map.queryRenderedFeatures.mockReturnValue([seattle]);
	await map.emitRender();
	await map.emitIdle();
	expect(cityValues(map)).toEqual(['50°']);
	expect(fetchMock).toHaveBeenCalledTimes(4);
});

it('drops queued temperature batches when the viewport starts moving', async () => {
	let finishBatch!: (response: Response) => void;
	const firstBatch = new Promise<Response>((resolve) => (finishBatch = resolve));
	const fetchMock = mockMapFetch()
		.mockResolvedValueOnce(temperatureMapResponse())
		.mockResolvedValueOnce(capabilities(currentForecast))
		.mockReturnValueOnce(firstBatch);
	const { map } = renderMap({ precipitationSoon: false });
	map.queryRenderedFeatures.mockReturnValue(
		Array.from({ length: 13 }, (_, index) =>
			place(`City ${index}`, index + 1, [-122, 47 + index * 0.1])
		)
	);
	await map.loadStyle();
	await map.emitRender();
	await map.emitIdle();
	expect(fetchMock).toHaveBeenCalledTimes(3);
	const batchSignal = fetchMock.mock.calls[2][1]?.signal;

	map.startMove();
	await map.emitRender();
	expect(batchSignal?.aborted).toBe(true);
	finishBatch(Response.json({ celsius: Array<number>(12).fill(0) }));
	await Promise.resolve();
	expect(fetchMock).toHaveBeenCalledTimes(3);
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

it('keeps the map mounted when a forecast refresh returns the same coordinates', async () => {
	const { view, map } = renderMap({});
	await view.rerender({ location: { ...defaultProps.location } });
	expect(map.remove).not.toHaveBeenCalled();
});
