import { expect, it, vi } from 'vitest';
import { load as loadOverview } from '../../routes/[lat=number],[lng=number]/+page.server';
import { load as loadDetails } from '../../routes/details/[lat=number],[lng=number]/[date]/+page.server';
import { day, hour } from '../../test/fixtures';
import { loadForecast } from './load-forecast.server';

const coordinates = { lat: '47.6062', lng: '-122.3321' };
const date = '2026-12-01';
const midnight = Date.parse(date) / 1000;

it.each(['Seattle', undefined])(
	'shares the forecast address %s across overview and details',
	async (address) => {
		const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () =>
			Response.json({
				formatted_address: address,
				timezone: 'UTC',
				daily: { data: [day(midnight)] },
				hourlyFromMidnight: [hour(midnight)]
			})
		);
		const overview = await loadOverview({ fetch, params: coordinates } as unknown as Parameters<
			typeof loadOverview
		>[0]);
		const details = await loadDetails({
			fetch,
			params: { ...coordinates, date }
		} as unknown as Parameters<typeof loadDetails>[0]);

		expect(fetch.mock.calls).toEqual([
			['/api/forecast?lat=47.6062&lng=-122.3321'],
			['/api/forecast?lat=47.6062&lng=-122.3321']
		]);
		expect(overview.loadedAt).toEqual(expect.any(Number));
		expect(details.loadedAt).toEqual(expect.any(Number));
		expect(overview.formattedAddress).toBe(address);
		expect(details.formattedAddress).toBe(address);
		expect(overview.location).toEqual({ lat: 47.6062, lng: -122.3321 });
		expect(details.day.time).toBe(midnight);
	}
);

it('retains the backend status and public error message', async () => {
	const fetch = vi
		.fn<typeof globalThis.fetch>()
		.mockResolvedValue(new Response(null, { status: 502 }));
	await expect(loadForecast(fetch, coordinates.lat, coordinates.lng)).rejects.toMatchObject({
		status: 502,
		body: { message: 'Error fetching weather data' }
	});
});

it('rejects a timezone unsupported by Intl before rendering', async () => {
	const fetch = vi
		.fn<typeof globalThis.fetch>()
		.mockResolvedValue(Response.json({ timezone: 'right/UTC' }));
	await expect(loadForecast(fetch, coordinates.lat, coordinates.lng)).rejects.toMatchObject({
		status: 502,
		body: { message: 'Error fetching weather data' }
	});
});
