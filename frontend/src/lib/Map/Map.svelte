<script lang="ts">
	import maplibregl from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { env } from '$env/dynamic/public';
	import { untrack } from 'svelte';
	import MapControls from './MapControls.svelte';
	import { loadRadarFrames, loadTemperatureFrames, type MapFrame } from './map-frames';
	import { createRasterOverlay, type RasterOverlayConfig } from './raster-overlay';
	import {
		createTemperatureLabels,
		createTemperatureValues,
		watchTemperatureCities,
		withTemperatureCities,
		type TemperatureCity
	} from './temperature-cities';

	import temp_base_style from './temp_base_style.json';
	import precip_base_style from './precip_base_style.json';

	interface Props {
		location: {
			lat: number;
			lng: number;
		};
		precipitationSoon: boolean;
		timezone: string;
	}

	let { location, precipitationSoon, timezone }: Props = $props();
	const lat = $derived(location.lat);
	const lng = $derived(location.lng);

	// LibreWXR base URL; override PUBLIC_LIBREWXR_BASE_URL to point at a self-hosted instance.
	const LIBREWXR_BASE_URL = env.PUBLIC_LIBREWXR_BASE_URL ?? 'https://api.librewxr.net';
	const RADAR_METADATA_URL = `${LIBREWXR_BASE_URL}/public/weather-maps.json`;
	const MAP_LAYERS = {
		Radar: {
			style: precip_base_style as unknown as maplibregl.StyleSpecification,
			id: 'librewxr-radar',
			maxzoom: 12,
			attribution: 'Radar © <a href="https://librewxr.net/">LibreWXR</a> (CC-BY 4.0)',
			loadFrames: (signal: AbortSignal) => loadRadarFrames(RADAR_METADATA_URL, signal)
		},
		Temperature: {
			style: withTemperatureCities(temp_base_style as unknown as maplibregl.StyleSpecification),
			id: 'geomet-temperature',
			maxzoom: 10,
			beforeLayer: 'Ocean',
			attribution:
				'Temperature data: <a href="https://eccc-msc.github.io/open-data/licence/readme_en/">Environment and Climate Change Canada</a>',
			loadFrames: loadTemperatureFrames
		}
	} satisfies Record<
		string,
		RasterOverlayConfig & { loadFrames: (signal: AbortSignal) => Promise<MapFrame[]> }
	>;
	type MapLayer = keyof typeof MAP_LAYERS;
	type Timeline = { layer: MapLayer; frames: MapFrame[] };
	const MAP_LAYER_NAMES = Object.keys(MAP_LAYERS) as MapLayer[];
	let preferredLayer = $state<MapLayer>();
	const requestedLayer = $derived(preferredLayer ?? (precipitationSoon ? 'Radar' : 'Temperature'));

	let loadedTimeline = $state.raw<Timeline>();
	let frameIndex = $state(0);
	let displayed = $state.raw<{ timeline: Timeline; index: number }>();
	let failedSwitch = $state<MapLayer>();
	let frameError = $state<string>();
	const mapLayer = $derived(
		failedSwitch === requestedLayer && displayed ? displayed.timeline.layer : requestedLayer
	);
	const frames = $derived(loadedTimeline?.layer === mapLayer ? loadedTimeline.frames : []);
	const selectedFrame = $derived(frames[frameIndex]);
	const displayedFrame = $derived(displayed?.timeline.frames[displayed.index]);
	const switchingLayer = $derived(displayed !== undefined && displayed.timeline.layer !== mapLayer);
	const loading = $derived(!frameError && (!displayedFrame || displayedFrame !== selectedFrame));

	function selectLayer(layer: MapLayer) {
		frameError = undefined;
		failedSwitch = undefined;
		preferredLayer = layer;
	}

	function stepFrame(offset: number) {
		frameError = undefined;
		frameIndex += offset;
	}

	function reportLoadFailure(layer: MapLayer) {
		if (displayed && displayed.timeline.layer !== layer) {
			failedSwitch = layer;
			frameError = `${layer} unavailable`;
		} else {
			frameError = displayed ? 'Frame unavailable' : 'Unavailable';
		}
	}

	function attachWeatherLayers(map: maplibregl.Map) {
		const raster = createRasterOverlay(map);
		const temperatureValues = createTemperatureValues();
		const showTemperatureCities = createTemperatureLabels(map);
		let cities = $state.raw<TemperatureCity[]>([]);
		let settledCities = $state.raw<TemperatureCity[]>();
		let valuesRevision = $state(0);
		const visibleTemperatureFrame = $derived(
			displayed?.timeline.layer === 'Temperature' ? displayedFrame : undefined
		);
		const needsCities = $derived(mapLayer === 'Temperature' || !!visibleTemperatureFrame);

		$effect(() => {
			if (!needsCities) {
				settledCities = undefined;
				return;
			}
			return watchTemperatureCities(
				map,
				(visible) => (cities = visible),
				(settled) => (settledCities = settled)
			);
		});

		$effect(() => {
			if (mapLayer !== 'Temperature' || !settledCities) return;
			const frame = frameError ? visibleTemperatureFrame : selectedFrame;
			if (!frame) return;
			const request = new AbortController();
			void temperatureValues.load(frame, settledCities, request.signal, () => {
				if (frame === visibleTemperatureFrame && !request.signal.aborted) {
					valuesRevision += 1;
				}
			});
			return () => request.abort();
		});

		$effect(() => {
			void valuesRevision;
			showTemperatureCities(cities, visibleTemperatureFrame, temperatureValues.get);
		});

		$effect(() => {
			const layer = mapLayer;
			const visible = untrack(() => displayed);
			if (visible?.timeline.layer === layer) {
				loadedTimeline = visible.timeline;
				frameIndex = visible.index;
				return;
			}

			loadedTimeline = undefined;
			failedSwitch = undefined;
			frameError = undefined;
			const config = MAP_LAYERS[layer];
			const request = new AbortController();

			async function loadFrames() {
				const available = await config.loadFrames(request.signal);
				if (request.signal.aborted || layer !== mapLayer) return;
				if (available.length === 0) {
					reportLoadFailure(layer);
					return;
				}
				frameIndex = Math.max(
					0,
					available.findLastIndex(({ kind }) => kind === 'observed')
				);
				loadedTimeline = { layer, frames: available };
			}

			const cancelBasemapListener = raster.whenBasemapReady(config.style, loadFrames);
			return () => {
				request.abort();
				cancelBasemapListener?.();
			};
		});

		$effect(() => {
			const timeline = loadedTimeline;
			const index = frameIndex;
			const frame = selectedFrame;
			if (!timeline || !frame || frame === untrack(() => displayedFrame)) return;

			const nextDisplay = { timeline, index };
			const layer = timeline.layer;
			return raster.stageFrame(MAP_LAYERS[layer], frame.tileUrl, {
				isCurrent: () => frame === selectedFrame,
				onReady: () => (displayed = nextDisplay),
				onError: () => reportLoadFailure(layer)
			});
		});
	}

	function theMap(lat: number, lng: number) {
		return (element: HTMLDivElement) => {
			const map = new maplibregl.Map({
				container: element,
				center: [lng, lat],
				zoom: 6,
				maxZoom: 19
			});

			attachWeatherLayers(map);
			return () => {
				map.remove();
				loadedTimeline = undefined;
				displayed = undefined;
				failedSwitch = undefined;
				frameError = undefined;
			};
		};
	}
</script>

<div class="relative max-h-[800px] min-h-[350px] w-full bg-neutral-200 after:block after:pt-[35%]">
	<div class="absolute inset-0 flex flex-col">
		<MapControls
			layers={MAP_LAYER_NAMES}
			selectedLayer={mapLayer}
			timelineLayer={displayed?.timeline.layer ?? mapLayer}
			displayedTime={displayedFrame?.time}
			{loading}
			{switchingLayer}
			{frameError}
			{timezone}
			canGoPrevious={!switchingLayer && !!selectedFrame && frameIndex > 0}
			canGoNext={!switchingLayer && !!selectedFrame && frameIndex < frames.length - 1}
			onLayerChange={selectLayer}
			onPrevious={() => stepFrame(-1)}
			onNext={() => stepFrame(1)}
		/>
		<div
			class="group min-h-0 flex-1 select-none"
			tabindex="-1"
			onpointerdown={(e) => e.currentTarget.focus()}
		>
			<!-- The map takes the space below the controls. MapLibre owns the inner element's
			     positioning. The focusable wrapper enables wheel and touch interaction on click. -->
			<div
				{@attach theMap(lat, lng)}
				class="pointer-events-none h-full w-full group-focus-within:pointer-events-auto"
			></div>
		</div>
	</div>
</div>
