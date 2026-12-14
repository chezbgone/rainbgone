// @vitest-environment jsdom
import { render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { expect, it, vi } from 'vitest';
import Minutely from './Minutely.svelte';

const motion = vi.hoisted(() => {
	const query = Object.assign(new EventTarget(), { matches: false });
	window.matchMedia = vi.fn().mockReturnValue(query);
	return query;
});

it('animates only while visible and redraws static forecasts without repeating fractional pixel resizes', async () => {
	let intersect: (visible: boolean) => void;
	const disconnect = vi.fn();
	vi.stubGlobal(
		'IntersectionObserver',
		class {
			constructor(callback: IntersectionObserverCallback) {
				intersect = (isIntersecting) =>
					callback(
						[{ isIntersecting } as IntersectionObserverEntry],
						this as unknown as IntersectionObserver
					);
			}
			observe() {}
			disconnect = disconnect;
		}
	);
	const frame = vi.fn((_callback: FrameRequestCallback) => 42);
	const cancel = vi.fn();
	vi.stubGlobal('requestAnimationFrame', frame);
	vi.stubGlobal('cancelAnimationFrame', cancel);
	vi.stubGlobal('devicePixelRatio', 1.25);
	const fill = vi.fn();
	const context = {
		fill,
		clearRect: vi.fn(),
		setTransform: vi.fn(),
		lineTo: vi.fn(),
		beginPath: vi.fn()
	};
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
		context as unknown as CanvasRenderingContext2D
	);
	const minutely = {
		summary: 'Rain soon.',
		data: [
			{ time: 0, precipIntensity: 0 },
			{ time: 60, precipIntensity: 0.1 }
		]
	};
	const { getByRole, rerender, unmount } = render(Minutely, { minutely });
	const canvas = getByRole('img', {
		name: /Peak intensity 0.1 inches per hour in 1 minute/
	}).querySelector('canvas')!;
	expect(frame).not.toHaveBeenCalled();
	intersect!(true);
	await tick();
	expect(canvas.width).toBe(438);
	expect(canvas.height).toBe(150);
	const resize = vi.spyOn(canvas, 'width', 'set');
	frame.mock.calls[0][0](performance.now());
	expect(resize).not.toHaveBeenCalled();
	expect(frame).toHaveBeenCalledTimes(2);
	intersect!(false);
	await tick();
	expect(cancel).toHaveBeenCalledWith(42);
	intersect!(true);
	await tick();
	expect(frame).toHaveBeenCalledTimes(3);
	motion.matches = true;
	motion.dispatchEvent(new Event('change'));
	await tick();
	expect(cancel).toHaveBeenCalledTimes(2);
	fill.mockClear();
	await rerender({ minutely: { ...minutely, data: [{ time: 0, precipIntensity: 0.3 }] } });
	expect(fill).toHaveBeenCalledOnce();
	expect(frame).toHaveBeenCalledTimes(3);
	unmount();
	expect(disconnect).toHaveBeenCalledOnce();
});
