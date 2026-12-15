import type { Feature, GeoJSON } from 'geojson';
import type {
	LayerSpecification,
	MapOptions,
	MapSourceDataEvent,
	RasterSourceSpecification,
	SourceSpecification,
	StyleSpecification
} from 'maplibre-gl';
import { vi } from 'vitest';

type SourceData = Pick<MapSourceDataEvent, 'sourceId' | 'isSourceLoaded' | 'tile'>;
type SourceEvent = 'sourcedata' | 'sourcedataabort';

class TileManagerMock {
	isLoaded = false;
	renderableIds: string[] = [];
	getRenderableIds = () => this.renderableIds;
}

class GeoJSONSourceMock {
	constructor(public data: GeoJSON | string) {}
	setData = vi.fn((data: GeoJSON) => (this.data = data));
}

export class MapMock {
	static instances: MapMock[] = [];
	private styleLoadListener?: () => void | Promise<void>;
	private sourceDataListeners = new Map<SourceEvent, Set<(event: SourceData) => void>>();
	private sourceErrorListeners = new Map<string, () => void>();
	private mapListeners = {
		movestart: new Set<() => void>(),
		render: new Set<() => void>(),
		idle: new Set<() => void>()
	};
	private idleOnceListeners = new Set<() => void>();
	private styleSources: Record<string, SourceSpecification> = {};
	geojsonSources = new Map<string, GeoJSONSourceMock>();
	style = { tileManagers: {} as Record<string, TileManagerMock> };
	isSourceLoaded = vi.fn((id: string) => this.style.tileManagers[id]?.isLoaded ?? false);
	addLayer = vi.fn<(layer: LayerSpecification, beforeId?: string) => void>();
	addSource = vi.fn<(id: string, source: SourceSpecification) => void>((id, source) => {
		if (source.type === 'raster') this.style.tileManagers[id] = new TileManagerMock();
		if (source.type === 'geojson') this.geojsonSources.set(id, new GeoJSONSourceMock(source.data));
	});
	setStyle = vi.fn<(style: StyleSpecification, options: { diff: boolean }) => void>((style) => {
		this.styleSources = style.sources;
		for (const id of this.geojsonSources.keys()) {
			if (!(id in style.sources)) this.geojsonSources.delete(id);
		}
		for (const [id, source] of Object.entries(style.sources)) {
			if (source.type === 'geojson' && !this.geojsonSources.has(id)) {
				this.geojsonSources.set(id, new GeoJSONSourceMock(source.data));
			}
		}
	});
	setPaintProperty = vi.fn();
	setFeatureState = vi.fn();
	removeFeatureState = vi.fn();
	removeLayer = vi.fn();
	removeSource = vi.fn<(id: string) => void>((id) => {
		delete this.style.tileManagers[id];
		this.geojsonSources.delete(id);
	});
	remove = vi.fn();
	triggerRepaint = vi.fn();
	queryRenderedFeatures = vi.fn<(_options: { layers: string[] }) => Feature[]>(() => []);

	constructor(readonly options: MapOptions) {
		MapMock.instances.push(this);
	}

	once(event: 'style.load' | 'idle', listener: () => void | Promise<void>) {
		if (event === 'idle') this.idleOnceListeners.add(listener);
		else this.styleLoadListener = listener;
	}

	off(_event: 'style.load', listener: () => void | Promise<void>) {
		if (this.styleLoadListener === listener) this.styleLoadListener = undefined;
	}

	async loadStyle() {
		const listener = this.styleLoadListener;
		this.styleLoadListener = undefined;
		await listener?.();
		await Promise.resolve();
	}

	on(event: keyof MapMock['mapListeners'], listener: () => void): { unsubscribe: () => void };
	on(event: SourceEvent, listener: (event: SourceData) => void): { unsubscribe: () => void };
	on(event: SourceEvent | keyof MapMock['mapListeners'], listener: (event: SourceData) => void) {
		if (event === 'movestart' || event === 'render' || event === 'idle') {
			const listeners = this.mapListeners[event];
			const callback = listener as () => void;
			listeners.add(callback);
			return { unsubscribe: () => listeners.delete(callback) };
		}
		const listeners = this.sourceDataListeners.get(event) ?? new Set();
		this.sourceDataListeners.set(event, listeners);
		listeners.add(listener);
		return { unsubscribe: () => listeners.delete(listener) };
	}

	startMove() {
		for (const listener of this.mapListeners.movestart) listener();
	}

	async emitRender() {
		for (const listener of this.mapListeners.render) listener();
		await Promise.resolve();
	}

	async emitIdle() {
		for (const listener of this.mapListeners.idle) listener();
		for (const listener of this.idleOnceListeners) listener();
		this.idleOnceListeners.clear();
		await Promise.resolve();
	}

	getLayer(id: string) {
		return this.setStyle.mock.lastCall?.[0].layers.find((layer) => layer.id === id);
	}

	getSource(id: string) {
		if (this.geojsonSources.has(id)) return this.geojsonSources.get(id);
		if (id in this.styleSources && this.styleSources[id].type === 'vector')
			return this.styleSources[id];
		if (!this.style.tileManagers[id]) return undefined;
		return {
			on: (_event: 'error', listener: () => void) => {
				this.sourceErrorListeners.set(id, listener);
				return { unsubscribe: () => this.sourceErrorListeners.delete(id) };
			}
		};
	}

	latestRasterSource() {
		return this.addSource.mock.calls.findLast(
			(call): call is [string, RasterSourceSpecification] => call[1].type === 'raster'
		);
	}

	async emitSourceData(data: Partial<SourceData> = {}, eventName: SourceEvent = 'sourcedata') {
		const event = {
			sourceId: data.sourceId ?? this.latestRasterSource()![0],
			isSourceLoaded: true,
			tile: {},
			...data
		};
		const tiles = this.style.tileManagers[event.sourceId];
		if (tiles) {
			tiles.isLoaded = event.isSourceLoaded;
			if (eventName === 'sourcedata' && event.tile) tiles.renderableIds = ['loaded-tile'];
		}
		for (const listener of this.sourceDataListeners.get(eventName) ?? []) listener(event);
		await Promise.resolve();
	}

	async failLoadingTiles() {
		this.sourceErrorListeners.get(this.latestRasterSource()![0])?.();
		await Promise.resolve();
	}
}
