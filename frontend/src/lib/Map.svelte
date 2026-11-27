<script lang="ts">
	import maplibregl from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { env } from '$env/dynamic/public';
	import { formatHourMinute } from './common/time';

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

	// LibreWXR base URL; override PUBLIC_LIBREWXR_BASE_URL to point at a self-hosted instance.
	const LIBREWXR_BASE_URL = env.PUBLIC_LIBREWXR_BASE_URL ?? 'https://api.librewxr.net';
	const RADAR_METADATA_URL = `${LIBREWXR_BASE_URL}/public/weather-maps.json`;
	const RADAR_LAYER_ID = 'librewxr-radar';
	const RADAR_OPACITY = 0.7;
	const RADAR_MAX_TILE_ZOOM = 12;
	const FRAME_DURATION_MS = 700;
	const FRAME_LOAD_TIMEOUT_MS = 10_000;

	interface RadarFrame {
		time: number;
		kind: 'observed' | 'forecast';
		tileUrl: string;
	}
	interface WeatherMaps {
		host?: string;
		radar?: { past?: unknown; nowcast?: unknown };
	}
	type FrameStatus = 'ready' | 'unavailable';

	let frames = $state.raw<RadarFrame[]>([]);
	let frameIndex = $state(0);
	let playing = $state(false);
	let settledFrame = $state.raw<{ frame: RadarFrame; status: FrameStatus }>();
	const selectedFrame = $derived(frames[frameIndex]);
	const selectedTime = $derived(selectedFrame && formatHourMinute(selectedFrame.time, timezone));
	const selectedKind = $derived(selectedFrame?.kind === 'forecast' ? 'Forecast' : 'Observed');
	const selectedStatus = $derived(
		settledFrame?.frame === selectedFrame ? settledFrame?.status : undefined
	);

	function radarFrames(host: string, frames: unknown, kind: RadarFrame['kind']): RadarFrame[] {
		if (!Array.isArray(frames)) return [];
		return frames.flatMap((frame: { time?: unknown; path?: unknown } | null) => {
			if (
				typeof frame?.time !== 'number' ||
				Number.isNaN(new Date(frame.time * 1000).getTime()) ||
				typeof frame.path !== 'string' ||
				!frame.path.startsWith('/')
			) {
				return [];
			}
			// size=256, color scheme=8 (Dark Sky), smooth=1 (gaussian), snow=0
			return [
				{ time: frame.time, kind, tileUrl: `${host}${frame.path}/256/{z}/{x}/{y}/8/1_0.png` }
			];
		});
	}

	async function loadRadarFrames(signal: AbortSignal): Promise<RadarFrame[]> {
		try {
			const response = await fetch(RADAR_METADATA_URL, { signal });
			if (!response.ok) return [];
			const data: WeatherMaps | null = await response.json();
			const host = data?.host?.replace(/\/+$/, '');
			if (!host || !data?.radar) return [];
			return [
				...radarFrames(host, data.radar.past, 'observed'),
				...radarFrames(host, data.radar.nowcast, 'forecast')
			].sort((a, b) => a.time - b.time);
		} catch {
			return [];
		}
	}

	function theMap(lat: number, lng: number, precipitationSoon: boolean) {
		return (element: HTMLDivElement) => {
			const style = (precipitationSoon
				? precip_base_style
				: temp_base_style) as unknown as maplibregl.StyleSpecification;

			const map = new maplibregl.Map({
				container: element,
				style,
				center: [lng, lat],
				zoom: 6,
				maxZoom: 19
			});
			const request = new AbortController();
			let visibleLayer: { id: string; frame: RadarFrame } | undefined;

			// TODO: gate this on `precipitationSoon` again once the temperature map is
			// implemented — for now the radar always loads since there's no other map to show.
			map.once('load', async () => {
				const availableFrames = await loadRadarFrames(request.signal);
				if (request.signal.aborted || !availableFrames.length) return;
				frameIndex = Math.max(
					0,
					availableFrames.findLastIndex(({ kind }) => kind === 'observed')
				);
				frames = availableFrames;
			});

			function removeRadarLayer(id: string) {
				map.removeLayer(id);
				map.removeSource(id);
			}

			$effect(() => {
				const frame = selectedFrame;
				if (!frame) return;
				if (frame === visibleLayer?.frame) {
					settledFrame = { frame, status: 'ready' };
					return;
				}
				settledFrame = undefined;

				// Keep the visible frame in place while the tiles for the selected one load.
				const id = visibleLayer?.id === RADAR_LAYER_ID ? `${RADAR_LAYER_ID}-next` : RADAR_LAYER_ID;
				map.addSource(id, {
					type: 'raster',
					tiles: [frame.tileUrl],
					tileSize: 256,
					maxzoom: RADAR_MAX_TILE_ZOOM,
					attribution: 'Radar © <a href="https://librewxr.net/">LibreWXR</a> (CC-BY 4.0)'
				});
				map.addLayer({
					id,
					type: 'raster',
					source: id,
					paint: {
						'raster-opacity': 0,
						'raster-opacity-transition': { duration: 0 },
						'raster-fade-duration': 0
					}
				});

				let pending = true;
				const sourceData = map.on('sourcedata', (event) => {
					// Wait for a successful tile event. MapLibre also reports errored sources as loaded.
					if (event.sourceId === id && event.tile && event.isSourceLoaded) settle('ready');
				});
				const sourceError = map
					.getSource<maplibregl.RasterTileSource>(id)
					?.on('error', () => settle('unavailable'));
				// A hanging request or a 404 without a fallback tile may emit neither event.
				const loadTimeout = setTimeout(() => settle('unavailable'), FRAME_LOAD_TIMEOUT_MS);

				function stopWaiting() {
					pending = false;
					sourceData.unsubscribe();
					sourceError?.unsubscribe();
					clearTimeout(loadTimeout);
				}

				function settle(status: FrameStatus) {
					stopWaiting();
					if (status === 'ready') {
						map.setPaintProperty(id, 'raster-opacity', RADAR_OPACITY);
						if (visibleLayer) removeRadarLayer(visibleLayer.id);
						visibleLayer = { id, frame };
					} else {
						removeRadarLayer(id);
					}
					settledFrame = { frame, status };
				}

				return () => {
					if (!pending) return;
					stopWaiting();
					removeRadarLayer(id);
				};
			});

			$effect(() => {
				if (!playing || !selectedStatus) return;
				// Track the selection even when consecutive frames have the same status.
				const nextFrameIndex = (frameIndex + 1) % frames.length;
				const timer = setTimeout(() => {
					frameIndex = nextFrameIndex;
				}, FRAME_DURATION_MS);
				return () => clearTimeout(timer);
			});

			return () => {
				request.abort();
				map.remove();
				playing = false;
				frames = [];
				settledFrame = undefined;
			};
		};
	}
</script>

<div class="relative max-h-[800px] min-h-[350px] w-full bg-neutral-200 after:block after:pt-[35%]">
	<div
		class="group absolute top-0 left-0 h-full w-full select-none"
		tabindex="-1"
		onpointerdown={(e) => e.currentTarget.focus()}
	>
		<!-- MapLibre owns this inner element (it sets position:relative on it); keeping our
		     absolute-fill positioning on the parent avoids the class conflict.
		     The map starts pointer-events:none so wheel/touch pass through to the page;
		     focusing the parent (click/tap) flips it interactive via group-focus-within. -->
		<div
			{@attach theMap(location.lat, location.lng, precipitationSoon)}
			class="pointer-events-none h-full w-full group-focus-within:pointer-events-auto"
		></div>
	</div>
	{#if selectedFrame}
		<div
			class:w-fit={frames.length === 1}
			class="absolute inset-x-2 top-2 z-10 mx-auto flex max-w-sm items-center gap-3 rounded-md bg-white/95 px-3 py-1.5 text-sm text-neutral-800 shadow-sm"
		>
			{#if frames.length > 1}
				<button
					type="button"
					class="min-h-9 w-16 shrink-0 cursor-pointer rounded border border-neutral-300 font-bold hover:bg-neutral-100"
					aria-label={playing ? 'Pause radar' : 'Play radar'}
					onclick={() => (playing = !playing)}
				>
					{playing ? 'Pause' : 'Play'}
				</button>
				<input
					class="h-9 min-w-0 flex-1 cursor-pointer accent-neutral-700"
					type="range"
					min="0"
					max={frames.length - 1}
					value={frameIndex}
					aria-label="Radar timeline"
					aria-valuetext={`${selectedTime}, ${selectedKind}`}
					onpointerdown={() => (playing = false)}
					oninput={(event) => {
						playing = false;
						frameIndex = event.currentTarget.valueAsNumber;
					}}
				/>
			{/if}
			<div class="ml-auto grid min-w-18 shrink-0 text-right leading-tight">
				<time
					class="font-bold tabular-nums"
					datetime={new Date(selectedFrame.time * 1000).toISOString()}
				>
					{selectedTime}
				</time>
				<span
					class={selectedFrame.kind === 'forecast'
						? 'text-xs text-blue-800'
						: 'text-xs text-neutral-600'}
				>
					{#if selectedStatus === 'ready'}
						{selectedKind}
					{:else if selectedStatus === 'unavailable'}
						Unavailable
					{:else}
						Loading…
					{/if}
				</span>
			</div>
		</div>
	{/if}
</div>
