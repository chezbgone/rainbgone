import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { formatDateKey } from '$lib/common/time';
import { hoursForDate } from '$lib/common/hourly';
import { loadForecast } from '$lib/Forecast/load-forecast.server';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export const load = (async ({ fetch, params }) => {
	const { lat, lng, date } = params;

	if (!datePattern.test(date)) {
		error(404, 'Forecast day not found');
	}

	const { forecast, formattedAddress, loadedAt } = await loadForecast(fetch, lat, lng);
	const days = forecast.daily.data;
	const dayIndex = days.findIndex((day) => formatDateKey(day.time, forecast.timezone) === date);

	if (dayIndex === -1) {
		error(404, 'Forecast day not found');
	}

	const day = days[dayIndex];
	const hourly = hoursForDate(forecast.hourlyFromMidnight, date, forecast.timezone);
	const previousDay = days[dayIndex - 1];
	const nextDay = days[dayIndex + 1];

	const weekday = (time: number) =>
		new Intl.DateTimeFormat(undefined, {
			timeZone: forecast.timezone,
			weekday: 'long'
		}).format(time * 1000);

	return {
		lat: Number(lat),
		lng: Number(lng),
		date,
		timezone: forecast.timezone,
		loadedAt,
		formattedAddress,
		day,
		hourly,
		links: {
			back: `/${lat},${lng}`,
			previous: previousDay
				? `/details/${lat},${lng}/${formatDateKey(previousDay.time, forecast.timezone)}`
				: null,
			previousLabel: previousDay ? weekday(previousDay.time) : null,
			next: nextDay
				? `/details/${lat},${lng}/${formatDateKey(nextDay.time, forecast.timezone)}`
				: null,
			nextLabel: nextDay ? weekday(nextDay.time) : null
		}
	};
}) satisfies PageServerLoad;
