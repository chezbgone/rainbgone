import type {
	Map,
	MapSourceDataEvent,
	RasterLayerSpecification,
	RasterSourceSpecification,
	RasterTileSource,
	StyleSpecification
} from 'maplibre-gl';

export interface RasterOverlayConfig {
	id: string;
	style: StyleSpecification;
	maxzoom: number;
	beforeLayer?: string;
	attribution: string;
}

interface FrameCallbacks {
	isCurrent: () => boolean;
	onReady: () => void;
	onError: () => void;
}

const FRAME_LOAD_TIMEOUT_MS = 10_000;
const FRAME_OPACITY = 0.7;

// isSourceLoaded includes errored tiles, and a previously loaded tile may have
// left the viewport. MapLibre 5 has no public raster query for drawable tiles.
// Keep the displayed frame if the internal API changes.
function isFrameReady(map: Map, id: string) {
	const manager = map.style?.tileManagers?.[id];
	if (typeof manager?.getRenderableIds !== 'function' || !map.isSourceLoaded(id)) return false;

	try {
		const ids = manager.getRenderableIds();
		return Array.isArray(ids) && ids.length > 0;
	} catch {
		return false;
	}
}

export function createRasterOverlay(map: Map) {
	let basemap: StyleSpecification | undefined;
	let visibleSourceId: string | undefined;

	function whenBasemapReady(style: StyleSpecification, onReady: () => void | Promise<void>) {
		if (basemap) {
			void onReady();
			return;
		}

		function onStyleLoad() {
			basemap = style;
			return onReady();
		}

		map.once('style.load', onStyleLoad);
		map.setStyle(style, { diff: false });
		return () => map.off('style.load', onStyleLoad);
	}

	function removeFrame(id: string) {
		map.removeLayer(id);
		map.removeSource(id);
	}

	function stageFrame(config: RasterOverlayConfig, tileUrl: string, callbacks: FrameCallbacks) {
		// Keep the visible frame in place while the tiles for the selected one load.
		const id = visibleSourceId === config.id ? `${config.id}-next` : config.id;
		const source: RasterSourceSpecification = {
			type: 'raster',
			tiles: [tileUrl],
			tileSize: 256,
			maxzoom: config.maxzoom,
			attribution: config.attribution
		};
		const overlay: RasterLayerSpecification = {
			id,
			type: 'raster',
			source: id,
			paint: {
				'raster-opacity': 0,
				'raster-opacity-transition': { duration: 0 },
				'raster-fade-duration': 0
			}
		};
		map.addSource(id, source);
		map.addLayer(overlay, config.beforeLayer);

		let pending = true;
		const sourceData = map.on('sourcedata', checkFrame);
		const sourceAbort = map.on('sourcedataabort', checkFrame);
		const sourceError = map.getSource<RasterTileSource>(id)?.on('error', failFrame);
		// A final 404 can settle the source without a completion event.
		const timeout = setTimeout(() => {
			if (!showFrameIfReady()) failFrame();
		}, FRAME_LOAD_TIMEOUT_MS);

		function checkFrame(event: MapSourceDataEvent) {
			if (event.sourceId !== id || !event.isSourceLoaded) return;
			// Offscreen tile cancellations fire while MapLibre is still updating its tile list.
			queueMicrotask(showFrameIfReady);
		}

		function showFrameIfReady() {
			if (!pending || !callbacks.isCurrent()) return false;
			if (!isFrameReady(map, id)) return false;

			stopWaiting();
			if (visibleSourceId) removeFrame(visibleSourceId);
			if (basemap === config.style) {
				map.setPaintProperty(id, 'raster-opacity', FRAME_OPACITY);
			} else {
				const style = config.style;
				const layers = [...style.layers];
				const before = layers.findIndex(({ id }) => id === config.beforeLayer);
				layers.splice(before === -1 ? layers.length : before, 0, {
					...overlay,
					paint: { ...overlay.paint, 'raster-opacity': FRAME_OPACITY }
				});
				// Include the staged source in the style diff to keep its loaded tiles.
				map.setStyle(
					{ ...style, layers, sources: { ...style.sources, [id]: source } },
					{ diff: true }
				);
				basemap = style;
			}
			visibleSourceId = id;
			callbacks.onReady();
			return true;
		}

		function stopWaiting() {
			pending = false;
			sourceData.unsubscribe();
			sourceAbort.unsubscribe();
			sourceError?.unsubscribe();
			clearTimeout(timeout);
		}

		function failFrame() {
			if (!pending || !callbacks.isCurrent()) return;
			cancel();
			callbacks.onError();
		}

		function cancel() {
			if (!pending) return;
			stopWaiting();
			removeFrame(id);
		}

		return cancel;
	}

	return { whenBasemapReady, stageFrame };
}
