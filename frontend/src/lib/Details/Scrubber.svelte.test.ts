// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte';
import { expect, it, vi } from 'vitest';
import { day, hour } from '../../test/fixtures';
import Page from '../../routes/details/[lat=number],[lng=number]/[date]/+page.svelte';

vi.hoisted(() => {
	window.matchMedia = vi.fn().mockReturnValue(Object.assign(new EventTarget(), { matches: true }));
});

function details() {
	const start = Date.parse('2024-11-03T07:00:00Z') / 1000;
	const hourly = Array.from({ length: 4 }, (_, i) =>
		hour(start + i * 3600, { temperature: 50 + i, humidity: null })
	);
	return render(Page, {
		data: {
			hourly,
			loadedAt: start * 1000,
			day: day(start),
			timezone: 'America/Los_Angeles',
			date: '2024-11-03',
			lat: 0,
			lng: 0,
			formattedAddress: '',
			links: { back: '/', previous: null, next: null, previousLabel: null, nextLabel: null }
		},
		form: null
	});
}

it('steps across the repeated local hour and keeps the charts accessible outside the slider', async () => {
	const { getByRole } = details();
	const slider = getByRole('slider', { name: 'Hourly forecast time' });
	const viewport = getByRole('region', { name: 'Hourly forecast timeline' });
	Object.defineProperty(viewport, 'clientWidth', { value: 200 });
	Object.defineProperty(slider.parentElement, 'offsetWidth', { value: 600 });
	const press = (key: string) => fireEvent.keyDown(slider, { key });
	expect(slider.getAttribute('aria-valuemax')).toBe('3');
	expect(slider.getAttribute('aria-valuenow')).toBe('1.5');
	await press('ArrowLeft');
	expect(slider.getAttribute('aria-valuetext')).toMatch(/1:00.*PDT/);
	expect(viewport.scrollLeft).toBe(100);
	await press('ArrowRight');
	expect(viewport.scrollLeft).toBe(300);
	expect(slider.getAttribute('aria-valuetext')).toMatch(/1:00.*PST/);
	await press('End');
	await press('ArrowUp');
	expect(slider.getAttribute('aria-valuenow')).toBe('3');
	await press('Home');
	await press('ArrowDown');
	expect(slider.getAttribute('aria-valuenow')).toBe('0');
	const chart = getByRole('img', {
		name: 'Temperature chart',
		description: /50°F to 53°F.*Feels like 48°F/
	});
	expect(slider.contains(chart)).toBe(false);
	expect(
		getByRole('img', { name: 'Humidity chart', description: 'Humidity unavailable.' })
	).toBeTruthy();
});

it('preserves native touch scrolling and selects fractional positions on tap', async () => {
	const slider = details().getByRole('slider');
	const surface = slider.parentElement!;
	vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 0, 100, 100));
	const touch = (type: string) =>
		fireEvent(
			surface,
			Object.assign(new Event(type, { bubbles: true }), {
				pointerType: 'touch',
				pointerId: 1,
				isPrimary: true,
				clientX: 35
			})
		);
	await touch('pointerdown');
	await touch('pointermove');
	await touch('pointercancel');
	expect(slider.getAttribute('aria-valuenow')).toBe('1.5');
	await touch('pointerdown');
	await touch('pointerup');
	expect(slider.getAttribute('aria-valuenow')).toBe('0.75');
});
