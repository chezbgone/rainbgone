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
	const TEMPERATURE_LAYER_ID = 'geomet-temperature';
	const TEMPERATURE_MAX_TILE_ZOOM = 7;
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

	async function loadTemperatureTileUrl(signal: AbortSignal): Promise<string | null> {
		try {
			const response = await fetch('/api/temperature-map', { signal });
			if (!response.ok) return null;
			const data: { tileUrl?: unknown } | null = await response.json();
			return typeof data?.tileUrl === 'string' && data.tileUrl.includes('{bbox-epsg-3857}')
				? data.tileUrl
				: null;
		} catch {
			return null;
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

			map.once('load', async () => {
				if (!precipitationSoon) {
					const tileUrl = await loadTemperatureTileUrl(request.signal);
					if (request.signal.aborted || !tileUrl) return;
					map.addSource(TEMPERATURE_LAYER_ID, {
						type: 'raster',
						tiles: [tileUrl],
						tileSize: 256,
						maxzoom: TEMPERATURE_MAX_TILE_ZOOM,
						attribution:
							'Temperature data: <a href="https://eccc-msc.github.io/open-data/licence/readme_en/">Environment and Climate Change Canada</a>'
					});
					map.addLayer(
						{
							id: TEMPERATURE_LAYER_ID,
							type: 'raster',
							source: TEMPERATURE_LAYER_ID,
							paint: { 'raster-opacity': 0.7 }
						},
						'Ocean'
					);
					return;
				}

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
	<div class="absolute inset-0 flex flex-col">
		{#if selectedFrame}
			<div
				role="group"
				aria-label="Radar playback"
				class="shrink-0 border-y border-neutral-200 bg-neutral-100 text-neutral-800"
			>
				<div class="mx-auto flex min-h-14 max-w-[800px] items-center justify-center gap-3 px-3">
					{#if frames.length > 1}
						<button
							type="button"
							class="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full px-2 text-sm font-semibold hover:bg-neutral-200 focus-visible:outline-2 focus-visible:outline-sky-700"
							aria-label={playing ? 'Pause radar' : 'Play radar'}
							onclick={() => (playing = !playing)}
						>
							<span aria-hidden="true" class="flex size-4 items-center justify-center">
								{#if playing}
									<span class="h-3 w-2.5 border-x-[3px] border-current"></span>
								{:else}
									<span
										class="size-0 border-y-[5px] border-l-8 border-y-transparent border-l-current"
									></span>
								{/if}
							</span>
							<span class="w-10 text-left">{playing ? 'Pause' : 'Play'}</span>
						</button>
						<div class="relative min-w-0 flex-1">
							<input
								class="radar-timeline block h-11 w-full cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-sky-700"
								class:text-sky-700={selectedFrame.kind === 'forecast'}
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
							<div
								aria-hidden="true"
								class="pointer-events-none absolute inset-x-2 top-1/2 mt-2 flex justify-between"
							>
								{#each frames as frame}
									<span
										class="h-1.5 border-l"
										class:border-neutral-400={frame.kind === 'observed'}
										class:border-sky-600={frame.kind === 'forecast'}
									></span>
								{/each}
							</div>
						</div>
					{/if}
					<div
						class="grid min-w-20 shrink-0 leading-tight"
						class:text-center={frames.length === 1}
						class:text-right={frames.length > 1}
					>
						<time
							class="text-base font-semibold whitespace-nowrap tabular-nums"
							datetime={new Date(selectedFrame.time * 1000).toISOString()}
						>
							{selectedTime}
						</time>
						<span
							class="text-xs"
							class:text-sky-700={selectedFrame.kind === 'forecast'}
							class:text-neutral-600={selectedFrame.kind === 'observed'}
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
			</div>
		{/if}
		<div
			class="group min-h-0 flex-1 select-none"
			tabindex="-1"
			onpointerdown={(e) => e.currentTarget.focus()}
		>
			<!-- The map takes the space below the controls. MapLibre owns the inner element's
			     positioning. The focusable wrapper enables wheel and touch interaction on click. -->
			<div
				{@attach theMap(location.lat, location.lng, precipitationSoon)}
				class="pointer-events-none h-full w-full group-focus-within:pointer-events-auto"
			></div>
		</div>
	</div>
</div>

<style>
	.radar-timeline {
		--track-color: var(--color-neutral-500);
		--thumb-border: var(--color-neutral-100);
		appearance: none;
		background: transparent;
	}

	.radar-timeline::-webkit-slider-runnable-track {
		height: 0.25rem;
		border-radius: 999px;
		background: var(--track-color);
	}

	.radar-timeline::-moz-range-track {
		height: 0.25rem;
		border-radius: 999px;
		background: var(--track-color);
	}

	.radar-timeline::-webkit-slider-thumb {
		appearance: none;
		width: 1rem;
		height: 1rem;
		margin-top: -0.375rem;
		border: 2px solid var(--thumb-border);
		border-radius: 50%;
		background: currentColor;
	}

	.radar-timeline::-moz-range-thumb {
		box-sizing: border-box;
		width: 1rem;
		height: 1rem;
		border: 2px solid var(--thumb-border);
		border-radius: 50%;
		background: currentColor;
	}

	@media (forced-colors: active) {
		.radar-timeline {
			--track-color: GrayText;
			--thumb-border: Canvas;
			color: CanvasText;
			forced-color-adjust: none;
		}

		.radar-timeline:focus-visible {
			outline-color: Highlight;
		}
	}
</style>
