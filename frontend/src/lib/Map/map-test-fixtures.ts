import { vi } from 'vitest';

export const first = { time: 1795611600, path: '/radar/first' };
export const latest = { time: first.time + 600, path: '/radar/latest' };
export const forecast = { time: first.time + 1200, path: '/radar/forecast' };
export const host = 'https://tiles.example.com';
export const temperatureLayer = 'GDPS_15km_AirTemp_2m';
export const temperatureTileUrl = `https://geo.meteo.gc.ca/geomet?BBOX={bbox-epsg-3857}&LAYERS=${temperatureLayer}&SLD_BODY=%3Cstyle%2F%3E`;
export const currentForecast = '2026-12-01T02:00:00Z';
export const nextForecast = '2026-12-01T03:00:00Z';
export const lastForecast = '2026-12-02T02:00:00Z';
export const referenceTime = '2026-11-30T12:00:00Z';

export function mockMapFetch() {
	const fetchMock = vi.fn<typeof fetch>();
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

export function temperatureMapResponse() {
	return Response.json({ tileUrl: temperatureTileUrl });
}

export function weatherMaps(radar: object) {
	return Response.json({ host, radar });
}

export function capabilities(times: string) {
	return new Response(`
		<WMS_Capabilities xmlns="http://www.opengis.net/wms">
			<Capability><Layer><Layer>
				<Name>${temperatureLayer}</Name>
				<Dimension name="time" default="${currentForecast}">${times}</Dimension>
				<Dimension name="reference_time" default="${referenceTime}">${referenceTime}</Dimension>
			</Layer></Layer></Capability>
		</WMS_Capabilities>
	`);
}

export function timedTileUrl(time: string) {
	return `${temperatureTileUrl}&TIME=${encodeURIComponent(time)}&DIM_REFERENCE_TIME=${encodeURIComponent(referenceTime)}`;
}

export function waitForAbort(signal: AbortSignal): Promise<never> {
	return new Promise((_resolve, reject) => {
		signal.addEventListener('abort', () => reject(signal.reason), { once: true });
	});
}

export function stalledResponse(signal: AbortSignal): Response {
	return new Response(
		new ReadableStream({
			start(body) {
				signal.addEventListener('abort', () => body.error(signal.reason), { once: true });
			}
		})
	);
}
