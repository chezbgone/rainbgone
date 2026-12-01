// @vitest-environment jsdom
import { render, within } from '@testing-library/svelte';
import { expect, it } from 'vitest';
import HourLabels from './HourLabels.svelte';
import { hoursBetween } from '../../test/fixtures';

const timezone = 'America/Los_Angeles';

it.each([
	['2026-03-08T08:00:00Z', '2026-03-09T07:00:00Z', 2, 23],
	['2026-11-01T07:00:00Z', '2026-11-02T08:00:00Z', 4, 25]
])('positions labels by elapsed hour when a day starts at %s', (start, end, index, length) => {
	const hours = hoursBetween(start, end);
	const { getByText } = render(HourLabels, { hours, timezone });
	const label = getByText('3am').parentElement!;
	expect(Number.parseFloat(label.style.left)).toBeCloseTo((index / length) * 100);
});

it('keeps the closing hour on the weather strip without repeating it on the chart axis', () => {
	const hours = hoursBetween('2026-11-02T08:00:00Z', '2026-11-03T08:00:00Z');
	const chart = render(HourLabels, { hours, timezone });
	const strip = render(HourLabels, { hours, timezone, showTemperature: true });

	expect(within(chart.container).getAllByText('12am')).toHaveLength(1);
	const midnightLabels = within(strip.container).getAllByText('12am');
	expect(midnightLabels).toHaveLength(2);
	expect(midnightLabels[1].parentElement?.style.left).toBe('100%');
});
