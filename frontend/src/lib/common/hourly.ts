import type { Forecast } from '$lib/Forecast/types';
import { formatDateKey } from './time';

type Hours = Forecast['hourly']['data'];

export function groupHoursByDate(series: Hours, timezone: string): Map<string, Hours> {
	const groups = new Map<string, Hours>();
	const lastIndices = new Map<string, number>();

	series.forEach((hour, index) => {
		const date = formatDateKey(hour.time, timezone);
		const hours = groups.get(date);
		if (hours) hours.push(hour);
		else groups.set(date, [hour]);
		lastIndices.set(date, index);
	});

	// Close each timeline with the next reading only if it's exactly one hour later.
	for (const [date, index] of lastIndices) {
		const last = series[index];
		const next = series[index + 1];
		const end = last.time + 3600;
		groups.get(date)!.push(next?.time === end ? next : { ...last, time: end });
	}
	return groups;
}

export function hoursForDate(series: Hours, date: string, timezone: string): Hours {
	return groupHoursByDate(series, timezone).get(date) ?? [];
}
