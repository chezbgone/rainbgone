import type { PageServerLoad } from './$types';
import { loadForecast } from '$lib/Forecast/load-forecast.server';

export const load = (async ({ fetch, params }) => {
	const { lat, lng } = params;
	const { forecast, formattedAddress } = await loadForecast(fetch, lat, lng);

	return {
		forecast,
		loadedAt: Date.now(),
		formattedAddress,
		location: { lat: Number(lat), lng: Number(lng) }
	};
}) satisfies PageServerLoad;
