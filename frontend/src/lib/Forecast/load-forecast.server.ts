import { error } from '@sveltejs/kit';
import type { Forecast } from './types';

export async function loadForecast(fetch: typeof globalThis.fetch, lat: string, lng: string) {
	const response = await fetch(`/api/forecast?${new URLSearchParams({ lat, lng })}`);
	if (!response.ok) {
		error(response.status, 'Error fetching weather data');
	}

	const { formatted_address, ...forecast } = (await response.json()) as Forecast & {
		formatted_address?: string;
	};
	return { forecast, formattedAddress: formatted_address };
}
