import { expect, it, vi } from 'vitest';
import { load } from './+page.server';

function search(fetch: typeof globalThis.fetch) {
	return load({ fetch, params: { address: 'Portland, OR' } } as Parameters<typeof load>[0]);
}

it('redirects a match to its coordinates', async () => {
	const fetch = vi
		.fn<typeof globalThis.fetch>()
		.mockResolvedValue(Response.json({ geometry: { location: { lat: 45.5, lng: -122.6 } } }));
	await expect(search(fetch)).rejects.toMatchObject({ status: 303, location: '/45.5,-122.6' });
	expect(fetch).toHaveBeenCalledWith('/api/geocode?address=Portland%2C+OR');
});

it('suggests refining an unknown location', async () => {
	await expect(search(async () => new Response(null, { status: 404 }))).rejects.toMatchObject({
		status: 404,
		body: { message: expect.stringContaining('Check the spelling') }
	});
});

it.each([
	['provider outage', async () => new Response('private details', { status: 503 })],
	[
		'network failure',
		async () => {
			throw new Error('private details');
		}
	],
	['invalid JSON', async () => new Response('bad data')],
	['missing coordinates', async () => Response.json({})],
	[
		'out-of-range coordinates',
		async () => Response.json({ geometry: { location: { lat: 91, lng: 0 } } })
	]
] as const)('reports a safe search error for %s', async (_, fetch) => {
	await expect(search(fetch)).rejects.toMatchObject({
		status: 502,
		body: { message: 'Location search is unavailable. Please try again later.' }
	});
});

it('prompts for a location when the address is blank', async () => {
	await expect(search(async () => new Response(null, { status: 400 }))).rejects.toMatchObject({
		status: 400,
		body: { message: 'Enter a city, postal code or address.' }
	});
});
