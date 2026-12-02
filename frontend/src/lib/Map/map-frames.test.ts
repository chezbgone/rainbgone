// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { loadRadarFrames, loadTemperatureFrames } from './map-frames';
import {
	capabilities,
	currentForecast,
	host,
	lastForecast,
	mockMapFetch,
	nextForecast,
	referenceTime,
	stalledResponse,
	temperatureLayer,
	temperatureMapResponse,
	temperatureTileUrl,
	timedTileUrl,
	waitForAbort,
	weatherMaps
} from './map-test-fixtures';

const radarMetadataUrl = 'https://radar.example.com/public/weather-maps.json';

afterEach(() => vi.useRealTimers());

it('looks up GeoMet metadata and pins sorted, distinct forecasts within 24 hours', async () => {
	const fetchMock = mockMapFetch()
		.mockResolvedValueOnce(temperatureMapResponse())
		.mockResolvedValueOnce(
			capabilities(
				`2026-12-01T01:00:00Z,${lastForecast},${nextForecast},${currentForecast},${nextForecast},2026-12-02T03:00:00Z`
			)
		);
	const frames = await loadTemperatureFrames(new AbortController().signal);

	expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/temperature-map', {
		signal: expect.any(AbortSignal)
	});
	expect(fetchMock).toHaveBeenNthCalledWith(
		2,
		`https://geo.meteo.gc.ca/geomet?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetCapabilities&layer=${temperatureLayer}`,
		{ signal: expect.any(AbortSignal) }
	);
	expect(frames).toEqual(
		[currentForecast, nextForecast, lastForecast].map((time) => ({
			time: Date.parse(time) / 1000,
			kind: 'forecast',
			tileUrl: timedTileUrl(time),
			modelRun: referenceTime
		}))
	);
});

it('expands GeoMet forecast intervals into valid timestamps', async () => {
	mockMapFetch()
		.mockResolvedValueOnce(temperatureMapResponse())
		.mockResolvedValueOnce(capabilities('2026-11-30T23:00:00Z/2026-12-04T23:00:00Z/PT3H'));
	const frames = await loadTemperatureFrames(new AbortController().signal);
	expect(frames.slice(0, 2).map(({ tileUrl }) => tileUrl)).toEqual([
		timedTileUrl(currentForecast),
		timedTileUrl('2026-12-01T05:00:00Z')
	]);
	expect(frames.at(-1)?.tileUrl).toBe(timedTileUrl(lastForecast));
});

it.each(['request', 'response body'])(
	'falls back to current temperature tiles when the capabilities %s stalls',
	async (stage) => {
		vi.useFakeTimers();
		const fetchMock = mockMapFetch()
			.mockResolvedValueOnce(temperatureMapResponse())
			.mockImplementationOnce(async (_url, init) => {
				const signal = init!.signal!;
				return stage === 'request' ? waitForAbort(signal) : stalledResponse(signal);
			});
		const loading = loadTemperatureFrames(new AbortController().signal);
		await vi.advanceTimersByTimeAsync(0);
		expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(false);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(true);
		expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(false);
		expect(await loading).toEqual([{ time: null, kind: 'forecast', tileUrl: temperatureTileUrl }]);
	}
);

it.each([
	['Radar', 'request', (signal: AbortSignal) => loadRadarFrames(radarMetadataUrl, signal)],
	['Temperature', 'response body', loadTemperatureFrames]
] as const)('times out the %s metadata %s', async (_layer, stage, loadFrames) => {
	vi.useFakeTimers();
	const fetchMock = mockMapFetch().mockImplementation(async (_url, init) => {
		const signal = init!.signal!;
		return stage === 'request' ? waitForAbort(signal) : stalledResponse(signal);
	});
	const loading = loadFrames(new AbortController().signal);
	await vi.advanceTimersByTimeAsync(5_000);
	expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
	expect(await loading).toEqual([]);
});

it.each([
	['missing metadata', () => Response.json({ host })],
	['empty frame lists', () => weatherMaps({ past: [], nowcast: [] })],
	['a failed response', () => new Response(null, { status: 503 })]
])('returns no radar frames with %s', async (_description, response) => {
	mockMapFetch().mockResolvedValue(response());
	expect(await loadRadarFrames(radarMetadataUrl, new AbortController().signal)).toEqual([]);
});
