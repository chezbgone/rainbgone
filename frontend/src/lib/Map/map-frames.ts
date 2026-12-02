export interface MapFrame {
	time: number | null;
	kind: 'observed' | 'forecast';
	tileUrl: string;
	modelRun?: string;
}

interface WeatherMaps {
	host?: string;
	radar?: { past?: unknown; nowcast?: unknown };
}

const METADATA_TIMEOUT_MS = 5_000;

async function withMetadataDeadline<T>(
	signal: AbortSignal,
	load: (signal: AbortSignal) => Promise<T>
): Promise<T> {
	if (signal.aborted) throw signal.reason;
	const request = new AbortController();
	const abort = () => request.abort();
	signal.addEventListener('abort', abort, { once: true });
	const timeout = setTimeout(abort, METADATA_TIMEOUT_MS);
	try {
		return await load(request.signal);
	} finally {
		clearTimeout(timeout);
		signal.removeEventListener('abort', abort);
	}
}

function fetchMetadata<T>(url: string, signal: AbortSignal): Promise<T | null> {
	return withMetadataDeadline(signal, async (requestSignal) => {
		const response = await fetch(url, { signal: requestSignal });
		return response.ok ? response.json() : null;
	});
}

function radarFrames(host: string, frames: unknown, kind: MapFrame['kind']) {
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
		return [{ time: frame.time, kind, tileUrl: `${host}${frame.path}/256/{z}/{x}/{y}/8/1_0.png` }];
	});
}

export async function loadRadarFrames(url: string, signal: AbortSignal): Promise<MapFrame[]> {
	try {
		const data = await fetchMetadata<WeatherMaps>(url, signal);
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

const HOUR_MS = 60 * 60 * 1000;

function forecastTimes(entry: string, start: number, end: number): number[] {
	const [first, last, period] = entry.trim().split('/');
	const firstTime = Date.parse(first);
	if (!Number.isFinite(firstTime)) return [];
	if (!last) return firstTime >= start && firstTime <= end ? [firstTime] : [];

	// GeoMet can publish hourly or three-hourly intervals instead of individual timestamps.
	const hours = /^PT([1-9]\d*)H$/.exec(period ?? '');
	if (!hours) return [];
	const step = Number(hours[1]) * HOUR_MS;
	const from = firstTime + Math.max(0, Math.ceil((start - firstTime) / step)) * step;
	const through = Math.min(end, Date.parse(last));
	const times: number[] = [];
	for (let time = from; time <= through; time += step) times.push(time);
	return times;
}

async function loadTemperatureForecasts(tileUrl: string, signal: AbortSignal): Promise<MapFrame[]> {
	const capabilitiesUrl = new URL(tileUrl);
	const layerName = capabilitiesUrl.searchParams.get('LAYERS');
	if (!layerName) return [];
	capabilitiesUrl.search = new URLSearchParams({
		SERVICE: 'WMS',
		VERSION: '1.3.0',
		REQUEST: 'GetCapabilities',
		layer: layerName
	}).toString();
	const response = await fetch(capabilitiesUrl.href, { signal });
	if (!response.ok) return [];

	const document = new DOMParser().parseFromString(await response.text(), 'application/xml');
	const layer = Array.from(document.getElementsByTagNameNS('*', 'Layer')).find((layer) =>
		Array.from(layer.children).some(
			(child) => child.localName === 'Name' && child.textContent?.trim() === layerName
		)
	);
	if (!layer) return [];
	const dimensions = Array.from(layer.children).filter((child) => child.localName === 'Dimension');
	const time = dimensions.find((dimension) => dimension.getAttribute('name') === 'time');
	const reference = dimensions.find(
		(dimension) => dimension.getAttribute('name') === 'reference_time'
	);
	const start = Date.parse(time?.getAttribute('default') ?? '');
	const runTime = Date.parse(reference?.getAttribute('default') ?? '');
	if (!Number.isFinite(start) || !Number.isFinite(runTime) || !time?.textContent) return [];

	const available = time.textContent
		.split(',')
		.flatMap((entry) => forecastTimes(entry, start, start + 24 * HOUR_MS));
	const toUTC = (time: number) => new Date(time).toISOString().replace('.000Z', 'Z');
	const modelRun = toUTC(runTime);
	return Array.from(new Set(available))
		.sort((a, b) => a - b)
		.map((time) => ({
			time: time / 1000,
			kind: 'forecast',
			tileUrl: `${tileUrl}&TIME=${encodeURIComponent(toUTC(time))}&DIM_REFERENCE_TIME=${encodeURIComponent(modelRun)}`,
			modelRun
		}));
}

export async function loadTemperatureFrames(signal: AbortSignal): Promise<MapFrame[]> {
	try {
		const data = await fetchMetadata<{ tileUrl?: unknown }>('/api/temperature-map', signal);
		const tileUrl = data?.tileUrl;
		if (typeof tileUrl !== 'string' || !tileUrl.includes('{bbox-epsg-3857}') || signal.aborted) {
			return [];
		}

		const forecasts = await withMetadataDeadline(signal, (requestSignal) =>
			loadTemperatureForecasts(tileUrl, requestSignal)
		).catch(() => []);
		if (signal.aborted) return [];
		// GeoMet can still serve its current frame if forecast metadata is unavailable.
		return forecasts.length > 0 ? forecasts : [{ time: null, kind: 'forecast', tileUrl }];
	} catch {
		return [];
	}
}
