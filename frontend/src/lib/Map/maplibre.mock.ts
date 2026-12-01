import type {
	LayerSpecification,
	MapOptions,
	MapSourceDataEvent,
	RasterSourceSpecification,
	StyleSpecification
} from 'maplibre-gl';
import { vi } from 'vitest';

type SourceData = Pick<MapSourceDataEvent, 'sourceId' | 'isSourceLoaded' | 'tile'>;
type SourceEvent = 'sourcedata' | 'sourcedataabort';

class TileManagerMock {
	isLoaded = false;
	renderableIds: string[] = [];
	loaded = () => this.isLoaded;
	getRenderableIds = () => this.renderableIds;
}

export class MapMock {
	static instances: MapMock[] = [];
	private styleLoadListener?: () => void | Promise<void>;
	private sourceDataListeners = new Map<SourceEvent, (event: SourceData) => void>();
	private sourceErrorListeners = new Map<string, () => void>();
	style = { tileManagers: {} as Record<string, TileManagerMock> };
	addLayer = vi.fn<(layer: LayerSpecification, beforeId?: string) => void>();
	addSource = vi.fn<(id: string, source: RasterSourceSpecification) => void>((id) => {
		this.style.tileManagers[id] = new TileManagerMock();
	});
	setStyle = vi.fn<(style: StyleSpecification, options: { diff: boolean }) => void>();
	setPaintProperty = vi.fn();
	removeLayer = vi.fn();
	removeSource = vi.fn<(id: string) => void>((id) => {
		delete this.style.tileManagers[id];
	});
	remove = vi.fn();

	constructor(readonly options: MapOptions) {
		MapMock.instances.push(this);
	}

	once(_event: 'style.load', listener: () => void | Promise<void>) {
		this.styleLoadListener = listener;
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

	on(event: SourceEvent, listener: (event: SourceData) => void) {
		this.sourceDataListeners.set(event, listener);
		return { unsubscribe: () => this.sourceDataListeners.delete(event) };
	}

	getSource(id: string) {
		return {
			on: (_event: 'error', listener: () => void) => {
				this.sourceErrorListeners.set(id, listener);
				return { unsubscribe: () => this.sourceErrorListeners.delete(id) };
			}
		};
	}

	async emitSourceData(data: Partial<SourceData> = {}, eventName: SourceEvent = 'sourcedata') {
		const event = {
			sourceId: this.addSource.mock.lastCall![0],
			isSourceLoaded: true,
			tile: {},
			...data
		};
		const tiles = this.style.tileManagers[event.sourceId];
		if (tiles) {
			tiles.isLoaded = event.isSourceLoaded;
			if (eventName === 'sourcedata' && event.tile) tiles.renderableIds = ['loaded-tile'];
		}
		this.sourceDataListeners.get(eventName)?.(event);
		await Promise.resolve();
	}

	async failLoadingTiles() {
		this.sourceErrorListeners.get(this.addSource.mock.lastCall![0])?.();
		await Promise.resolve();
	}
}
