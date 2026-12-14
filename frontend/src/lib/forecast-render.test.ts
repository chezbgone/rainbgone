import { render } from 'svelte/server';
import { expect, it, vi } from 'vitest';
import { day, hour } from '../test/fixtures';
import Current from './Current.svelte';
import Minutely from './Minutely.svelte';
import InstantDetails from './Details/InstantDetails.svelte';

// Vitest resolves the browser motion module even in server rendering tests.
vi.mock('svelte/motion', () => ({ prefersReducedMotion: { current: false } }));

const time = 1794351600;

it('server renders missing current measurements without units and preserves zero readings', () => {
	const { body } = render(Current, {
		props: {
			currently: {
				time,
				temperature: 50,
				summary: 'Clear',
				icon: 'clear-day',
				dewPoint: null,
				humidity: 0,
				uvIndex: 0
			},
			daily: {
				summary: 'Clear',
				data: [day(time, { temperatureLow: null, temperatureHigh: undefined })]
			}
		}
	});
	expect(body).toContain('50° Clear.');
	expect(body).toContain('0%');
	expect(body.match(/N\/A/g)).toHaveLength(7);
	expect(body).not.toMatch(/NaN|undefined|N\/A(°| mph| mi| mb)|Wind from/);
});

it('keeps exact hourly readings but does not interpolate through missing data', () => {
	const hours = [
		hour(time),
		hour(time + 3600, { windSpeed: null, windBearing: null, humidity: undefined })
	];
	const at = (hour: number) => render(InstantDetails, { props: { hours, hour } }).body;
	expect(at(0)).toContain('50%');
	expect(at(0)).toContain('5.0 mph');
	expect(at(0.5).match(/N\/A/g)).toHaveLength(2);
	expect(at(0.5)).not.toMatch(/Wind from|NaN|N\/A mph/);
});

it('omits the precipitation chart when the minute forecast is empty', () => {
	const { body } = render(Minutely, { props: { minutely: { summary: 'Dry', data: [] } } });
	expect(body).not.toContain('<canvas');
});
