// @vitest-environment jsdom
import { render, within } from '@testing-library/svelte';
import { expect, it, vi } from 'vitest';
import Daily from './Daily.svelte';
import { day, hoursBetween } from '../../test/fixtures';

it('keeps each daily row on its local date when morning backfill is unavailable', () => {
	const days = ['2026-11-10', '2026-11-11'].map((date) =>
		day(Date.parse(`${date}T00:00:00Z`) / 1000)
	);
	const { container } = render(Daily, {
		daily: { summary: 'Fixture', icon: 'clear-day', data: days },
		hourlyFromMidnight: hoursBetween('2026-11-10T15:00:00Z', '2026-11-13T00:00:00Z'),
		lat: 0,
		lng: 0,
		timezone: 'UTC'
	});
	const rows = container.querySelectorAll('details');
	expect(within(rows[0]).queryByText('1am')).toBeNull();
	const firstTimelineLabel = within(rows[1]).getAllByTestId('timeline-hour-label')[0];
	expect(firstTimelineLabel.textContent).toBe('12am');
});

it('keeps daily rows usable when a later day has no hourly coverage', () => {
	const days = ['2026-11-10', '2026-11-11'].map((date) =>
		day(Date.parse(`${date}T00:00:00Z`) / 1000)
	);
	const { getByText, getAllByRole } = render(Daily, {
		daily: { summary: 'Fixture', icon: 'clear-day', data: days },
		hourlyFromMidnight: hoursBetween('2026-11-10T15:00:00Z', '2026-11-10T23:00:00Z'),
		lat: 0,
		lng: 0,
		timezone: 'UTC'
	});
	expect(getByText('No hourly timeline is available.')).toBeTruthy();
	expect(getAllByRole('link', { name: 'more details', hidden: true })).toHaveLength(2);
});

it('groups a week of hours once with one local date formatter', () => {
	const series = hoursBetween('2026-11-10T08:00:00Z', '2026-11-17T07:00:00Z');
	const days = series.filter((_, i) => i % 24 === 0).map((h) => day(h.time));
	const parts = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
	try {
		const { container } = render(Daily, {
			daily: { summary: 'Fixture', icon: 'clear-day', data: days },
			hourlyFromMidnight: series,
			lat: 0,
			lng: 0,
			timezone: 'America/Los_Angeles'
		});
		expect(container.querySelectorAll('details')).toHaveLength(7);
		// Each row also formats its date for the lookup and its details link.
		expect(parts.mock.calls.length).toBeLessThanOrEqual(series.length + 2 * days.length);
		expect(new Set(parts.mock.contexts).size).toBe(1);
	} finally {
		parts.mockRestore();
	}
});
