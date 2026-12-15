import type { Map, StyleSpecification } from 'maplibre-gl';
import { afterEach, expect, it, vi } from 'vitest';
import { MapMock } from './maplibre.mock';
import { createRasterOverlay } from './raster-overlay';

const radarStyle: StyleSpecification = { version: 8, sources: {}, layers: [] };
const radar = { id: 'radar', style: radarStyle, maxzoom: 12, attribution: 'Radar' };
const tileUrl = 'https://tiles.example.com/{z}/{x}/{y}.png';

function frameCallbacks() {
	return { isCurrent: vi.fn(() => true), onReady: vi.fn(), onError: vi.fn() };
}

async function loadRadarFrame() {
	const map = new MapMock({ container: 'map' });
	const raster = createRasterOverlay(map as unknown as Map);
	raster.whenBasemapReady(radarStyle, () => {});
	await map.loadStyle();
	raster.stageFrame(radar, tileUrl, frameCallbacks());
	await map.emitSourceData();
	return { map, raster };
}

afterEach(() => vi.useRealTimers());

it('promotes a staged frame after offscreen tiles cancel if drawable tiles remain', async () => {
	vi.useFakeTimers();
	const { map, raster } = await loadRadarFrame();
	const callbacks = frameCallbacks();
	raster.stageFrame(radar, tileUrl, callbacks);

	await map.emitSourceData({ isSourceLoaded: false });
	const tiles = map.style.tileManagers['radar-next'];
	const cancellation = map.emitSourceData({}, 'sourcedataabort');
	// Panning can remove more tiles after the last request is canceled.
	tiles.renderableIds = [];
	await cancellation;
	expect(callbacks.onReady).not.toHaveBeenCalled();
	expect(map.removeLayer).not.toHaveBeenCalled();

	await map.emitSourceData({ isSourceLoaded: false });
	await map.emitSourceData({}, 'sourcedataabort');
	expect(callbacks.onReady).toHaveBeenCalledOnce();
	await vi.advanceTimersByTimeAsync(10_000);
	expect(callbacks.onError).not.toHaveBeenCalled();
	expect(map.removeLayer).toHaveBeenCalledExactlyOnceWith('radar');
});

it('promotes a drawable frame when the last tile settles without an event', async () => {
	vi.useFakeTimers();
	const { map, raster } = await loadRadarFrame();
	const callbacks = frameCallbacks();
	raster.stageFrame(radar, tileUrl, callbacks);

	await map.emitSourceData({ isSourceLoaded: false });
	// MapLibre can mark the last tile settled after a 404 without emitting sourcedata.
	map.style.tileManagers['radar-next'].isLoaded = true;
	await vi.advanceTimersByTimeAsync(10_000);

	expect(callbacks.onReady).toHaveBeenCalledOnce();
	expect(callbacks.onError).not.toHaveBeenCalled();
	expect(map.removeSource).toHaveBeenCalledExactlyOnceWith('radar');
});

it('cancels a staged frame and ignores readiness already queued for it', async () => {
	vi.useFakeTimers();
	const { map, raster } = await loadRadarFrame();
	const callbacks = frameCallbacks();
	const cancel = raster.stageFrame(radar, tileUrl, callbacks);

	const completion = map.emitSourceData();
	cancel();
	await completion;
	await vi.advanceTimersByTimeAsync(10_000);

	expect(callbacks.onReady).not.toHaveBeenCalled();
	expect(callbacks.onError).not.toHaveBeenCalled();
	expect(map.removeSource).toHaveBeenCalledExactlyOnceWith('radar-next');
});

it('keeps a staged source when applying a different basemap and layer order', async () => {
	const { map, raster } = await loadRadarFrame();
	const style: StyleSpecification = {
		version: 8,
		sources: {},
		layers: [{ id: 'Ocean', type: 'background' }]
	};
	const temperature = { ...radar, id: 'temperature', style, beforeLayer: 'Ocean' };
	const callbacks = frameCallbacks();
	raster.stageFrame(temperature, tileUrl, callbacks);
	expect(map.setStyle).toHaveBeenCalledOnce();
	expect(map.removeSource).not.toHaveBeenCalled();

	await map.emitSourceData();
	expect(callbacks.onReady).toHaveBeenCalledOnce();
	expect(map.removeSource).toHaveBeenCalledExactlyOnceWith('radar');
	const [nextStyle, options] = map.setStyle.mock.lastCall!;
	const [sourceId, stagedSource] = map.addSource.mock.lastCall!;
	expect(options.diff).toBe(true);
	expect(nextStyle.sources[sourceId]).toEqual(stagedSource);
	expect(nextStyle.layers.map(({ id }) => id)).toEqual([sourceId, 'Ocean']);
	expect(nextStyle.layers[0]).toMatchObject({ paint: { 'raster-opacity': 0.7 } });
});

it.each(['sourcedata', 'sourcedataabort', 'silent 404'] as const)(
	'keeps the displayed frame when %s settles without drawable tiles',
	async (event) => {
		vi.useFakeTimers();
		const { map, raster } = await loadRadarFrame();
		const callbacks = frameCallbacks();
		raster.stageFrame(radar, tileUrl, callbacks);

		if (event === 'silent 404') {
			map.style.tileManagers['radar-next'].isLoaded = true;
		} else {
			await map.emitSourceData({ tile: undefined }, event);
			expect(map.isSourceLoaded).toHaveBeenCalledWith('radar-next');
		}
		expect(map.removeSource).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(10_000);

		expect(callbacks.onReady).not.toHaveBeenCalled();
		expect(callbacks.onError).toHaveBeenCalledOnce();
		expect(map.removeLayer).toHaveBeenCalledExactlyOnceWith('radar-next');
		expect(map.removeSource).toHaveBeenCalledExactlyOnceWith('radar-next');
	}
);

it('rechecks source readiness when more tiles start loading before promotion', async () => {
	const { map, raster } = await loadRadarFrame();
	const callbacks = frameCallbacks();
	raster.stageFrame(radar, tileUrl, callbacks);

	const completion = map.emitSourceData();
	map.style.tileManagers['radar-next'].isLoaded = false;
	await completion;
	expect(callbacks.onReady).not.toHaveBeenCalled();
	expect(map.removeLayer).not.toHaveBeenCalled();

	await map.emitSourceData();
	expect(callbacks.onReady).toHaveBeenCalledOnce();
});

it.each(['missing', 'throwing'])(
	'keeps the displayed frame if the tile query is %s',
	async (mode) => {
		vi.useFakeTimers();
		const { map, raster } = await loadRadarFrame();
		const callbacks = frameCallbacks();
		raster.stageFrame(radar, tileUrl, callbacks);
		const manager = map.style.tileManagers['radar-next'];
		if (mode === 'missing') {
			Reflect.deleteProperty(manager, 'getRenderableIds');
		} else {
			manager.getRenderableIds = () => {
				throw new Error('Unavailable');
			};
		}

		await map.emitSourceData();
		await vi.advanceTimersByTimeAsync(10_000);

		expect(callbacks.onReady).not.toHaveBeenCalled();
		expect(callbacks.onError).toHaveBeenCalledOnce();
		expect(map.removeSource).toHaveBeenCalledExactlyOnceWith('radar-next');
	}
);

it('discards only the staged frame when a source error races with readiness', async () => {
	vi.useFakeTimers();
	const { map, raster } = await loadRadarFrame();
	const callbacks = frameCallbacks();
	raster.stageFrame(radar, tileUrl, callbacks);

	const completion = map.emitSourceData();
	await map.failLoadingTiles();
	await completion;
	await vi.advanceTimersByTimeAsync(10_000);

	expect(callbacks.onReady).not.toHaveBeenCalled();
	expect(callbacks.onError).toHaveBeenCalledOnce();
	expect(map.removeSource).toHaveBeenCalledExactlyOnceWith('radar-next');
});
