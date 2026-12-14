import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

const unavailable = 'Location search is unavailable. Please try again later.';

export const load = (async ({ fetch, params }) => {
	const query = new URLSearchParams({ address: params.address });
	const response = await fetch(`/api/geocode?${query}`).catch(() => error(502, unavailable));
	if (response.status === 404) {
		error(404, 'Location not found. Check the spelling or add a state or country.');
	}
	if (response.status === 400) {
		error(400, 'Enter a city, postal code or address.');
	}
	if (!response.ok) error(502, unavailable);

	const result = await response.json().catch(() => error(502, unavailable));
	const { lat, lng } = result?.geometry?.location ?? {};
	if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
		error(502, unavailable);
	}
	redirect(303, `/${lat},${lng}`);
}) satisfies PageServerLoad;
