// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import WeatherAdvisories from './WeatherAdvisories.svelte';
import type { WeatherAlert } from './types';

const loadedAt = Date.parse('2026-12-01T22:00:00Z');
const now = loadedAt / 1000;
const timezone = 'America/New_York';
const warning: WeatherAlert = {
	title: 'Winter Storm Warning',
	regions: ['New York County', 'Kings County'],
	severity: 'Severe',
	time: now - 3600,
	expires: now + 3600,
	description: 'Heavy snow is expected.\n\nTravel may be difficult.',
	uri: 'https://www.weather.gov/okx/'
};

afterEach(() => vi.useRealTimers());

it('renders each unexpired headline and discloses its official details on demand', async () => {
	vi.useFakeTimers();
	vi.setSystemTime(loadedAt);
	const { container, getByRole, getByText, queryByText } = render(WeatherAdvisories, {
		alerts: [
			{ ...warning, title: 'Expired Advisory', expires: now },
			warning,
			{ ...warning, title: 'Coastal Flood Advisory', expires: -999, uri: 'invalid source' }
		],
		timezone,
		loadedAt
	});

	expect(queryByText('Expired Advisory')).toBeNull();
	const first = getByText(warning.title).closest('summary')!;
	const second = getByText('Coastal Flood Advisory').closest('summary')!;
	expect(first.querySelector('time')?.textContent).toContain('6:00 PM EST');
	expect(second.querySelector('time')).toBeNull();
	expect(container.querySelector('details[open]')).toBeNull();

	await fireEvent.click(first);
	expect(first.closest('details')?.open).toBe(true);
	expect(second.closest('details')?.open).toBe(false);
	expect(first.nextElementSibling?.textContent).toContain(warning.description);
	const source = getByRole('link', { name: 'View official alert' });
	expect(source.getAttribute('href')).toBe(warning.uri);
	expect(source.getAttribute('target')).toBe('_blank');

	await fireEvent.click(first);
	await fireEvent.click(second);
	expect(second.closest('details')?.open).toBe(true);
	expect(container.querySelector('details[open] a')).toBeNull();
});

it('removes an expired advisory while the page is open and hides the empty section', async () => {
	vi.useFakeTimers();
	vi.setSystemTime(loadedAt);
	const { queryByRole, getByText, rerender } = render(WeatherAdvisories, { timezone, loadedAt });
	const section = () => queryByRole('region', { name: 'Weather advisories' });
	expect(section()).toBeNull();

	await rerender({ alerts: [{ ...warning, expires: now + 1 }] });
	expect(getByText(warning.title)).toBeTruthy();
	await vi.advanceTimersByTimeAsync(1000);
	expect(section()).toBeNull();

	await rerender({ alerts: [{ ...warning, title: 'Snow Squall Warning', expires: now + 2 }] });
	expect(getByText('Snow Squall Warning')).toBeTruthy();
	await rerender({ alerts: [] });
	expect(section()).toBeNull();
});

it('rechecks expiration on return even if the browser suspended the timer', async () => {
	vi.useFakeTimers();
	vi.setSystemTime(loadedAt);
	const { queryByText } = render(WeatherAdvisories, {
		timezone,
		loadedAt,
		alerts: [{ ...warning, expires: now + 1 }]
	});
	vi.setSystemTime(loadedAt + 1000);
	expect(queryByText(warning.title)).toBeTruthy();
	await fireEvent(document, new Event('visibilitychange'));
	expect(queryByText(warning.title)).toBeNull();
});
