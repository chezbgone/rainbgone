<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import type { Forecast } from '$lib/Forecast/types';

	interface Props {
		minutely: Forecast['minutely'];
	}

	interface Point {
		intensity: number;
		error: number;
	}

	let { minutely }: Props = $props();
	let canvas = $state<HTMLCanvasElement>();
	let visible = $state(false);
	let visibilityState = $state<DocumentVisibilityState>();

	const width = 350;
	const height = 120;

	const minutes = $derived(minutely.data.slice(0, 61));
	const hasPrecip = $derived(minutes.some((minute) => minute.precipIntensity > 0));
	const description = $derived.by(() => {
		if (!hasPrecip) return '';
		const peak = minutes.reduce((best, minute) =>
			minute.precipIntensity > best.precipIntensity ? minute : best
		);
		const delay = Math.round((peak.time - minutes[0].time) / 60);
		const when = delay === 0 ? 'now' : `in ${delay} minute${delay === 1 ? '' : 's'}`;
		return `Next hour precipitation. ${minutely.summary} Peak intensity ${peak.precipIntensity} inches per hour ${when}.`;
	});
	const clamp = (value: number, min = 0, max = 1) => Math.min(Math.max(value, min), max);

	const transformIntensity = (rawIntensity: number) => {
		const mediumIntensity = 1 / 3;
		const transformed = 1 - Math.exp(-2.209389806 * Math.sqrt(rawIntensity));

		if (transformed <= 0.5) {
			return transformed * (mediumIntensity / 0.5);
		}
		return mediumIntensity + (transformed - 0.5) * ((1 - mediumIntensity) / 0.5);
	};

	const points: Point[] = $derived(
		minutes.map((minute) => {
			const intensity = transformIntensity(minute.precipIntensity);

			return {
				intensity,
				error:
					minute.precipIntensity > 0
						? 0.0025 * Math.min(10, (minute.precipIntensityError ?? 0) / minute.precipIntensity)
						: 0
			};
		})
	);

	const wobbleTable = [
		26, 25, 25, 24, 22, 20, 18, 17, 16, 16, 17, 20, 23, 26, 29, 31, 33, 33, 32, 30, 27, 24, 21, 19,
		18, 17, 17, 19, 21, 25, 28, 30, 32, 33, 33, 32, 30, 28, 27, 25, 24, 24, 25, 26, 27, 29, 29, 30,
		29, 28, 27, 26, 25, 24, 23, 21, 20, 18, 17, 17, 17, 16, 16, 16, 15, 16, 17, 19, 22, 25, 28, 30,
		32, 34, 36, 37, 39, 40, 40, 39, 37, 35, 32, 30, 29, 27, 26, 25, 23, 22, 21, 22, 24, 28, 32, 35,
		38, 39, 38, 37, 36, 35, 35, 35, 35, 35, 35, 34, 33, 32, 32, 33, 34, 37, 39, 40, 41, 40, 38, 35,
		32, 29, 27, 26, 26, 26, 27, 28, 28, 28, 27, 25, 23, 21, 19, 17, 16, 15, 14, 14, 13, 13, 13, 12,
		12, 11, 10, 10, 10, 11, 13, 15, 17, 20, 22, 25, 28, 32, 34, 35, 35, 33, 29, 24, 18, 13, 9, 6, 4,
		2, 0, 0, 1, 3, 6, 8, 9, 10, 9, 8, 7, 7, 8, 9, 10, 11, 11, 10, 7, 4, 2, 0, 0, 1, 4, 7, 12, 16,
		19, 21, 22, 22, 21, 21, 23, 25, 28, 32, 35, 37, 38, 39, 40, 40, 39, 39, 37, 35, 33, 30, 26, 23,
		19, 15, 12, 10, 8, 7, 8, 9, 11, 15, 18, 22, 26, 30, 33, 35, 36, 36, 36, 36, 36, 38, 39, 40, 41,
		41, 39, 37, 35, 32, 30, 28, 27, 26
	];

	const wobbleOffset = (x: number, time: number) => {
		const negativeIndex = ((x - time) * wobbleTable.length) | 0;
		const positiveIndex = ((x + time) * wobbleTable.length) | 0;

		return (
			8 *
			(wobbleTable[(positiveIndex + wobbleTable.length) % wobbleTable.length] -
				wobbleTable[(negativeIndex + wobbleTable.length) % wobbleTable.length])
		);
	};

	function drawFrame(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, time: number) {
		const ratio = window.devicePixelRatio || 1;
		const pixelWidth = Math.round(width * ratio);
		const pixelHeight = Math.round(height * ratio);
		if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
		if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
		context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
		context.clearRect(0, 0, width, height);

		context.fillStyle = '#80a5d6';
		context.beginPath();

		for (let index = points.length; index--; ) {
			const point = points[index];
			const normalizedX = points.length > 0 ? index / points.length : 0;
			const x = points.length > 1 ? (index * width) / (points.length - 1) : 0;
			const wobbleIntensity = clamp(point.error, 0, 0.00015);
			const intensity = clamp(point.intensity + wobbleIntensity * wobbleOffset(normalizedX, time));

			context.lineTo(x, height * (1 - intensity));
		}

		context.lineTo(-10, height);
		context.lineTo(width, height);
		context.fill();
	}

	$effect(() => {
		if (!canvas) return;
		if (typeof IntersectionObserver === 'undefined') {
			visible = true;
			return;
		}
		visible = false;
		const observer = new IntersectionObserver((entries) => {
			visible = entries[entries.length - 1].isIntersecting;
		});
		observer.observe(canvas);
		return () => observer.disconnect();
	});

	$effect(() => {
		const element = canvas;
		if (!element || !visible || visibilityState === 'hidden') return;
		const context = element.getContext('2d');
		if (!context) return;

		drawFrame(element, context, 0);
		if (prefersReducedMotion.current) return;

		const start = performance.now();
		let frameId: number;
		const animate = (now: number) => {
			drawFrame(element, context, ((now - start) * 0.0001) % 1);
			frameId = requestAnimationFrame(animate);
		};
		frameId = requestAnimationFrame(animate);
		return () => cancelAnimationFrame(frameId);
	});
</script>

<svelte:document bind:visibilityState />

{#if hasPrecip}
	<div class="mx-auto px-4 pt-2 text-center">
		<div class="text-lg font-light wrap-anywhere">Next Hour: {minutely.summary}</div>

		<div role="img" aria-label={description} class="mx-auto flex max-w-fit items-start gap-2 pt-4">
			<div class="min-w-0">
				<div class="relative h-[120px]">
					<canvas
						aria-hidden="true"
						bind:this={canvas}
						{width}
						{height}
						class="block h-full w-[350px] max-w-full"
					></canvas>
					<div class="pointer-events-none absolute inset-x-0 top-0 h-full">
						{#each Array(3) as _}
							<div
								class="h-[33.333333%] border-r border-dashed border-neutral-400 not-last:border-b"
							></div>
						{/each}
					</div>
				</div>

				<!-- ticks -->
				<div class="flex justify-between">
					{#each Array(7) as _}
						<span class="h-2 border-l-2 border-neutral-400"></span>
					{/each}
				</div>

				<!-- labels -->
				<div class="flex h-4 justify-between pb-8">
					{#each Array(7) as _, i}
						<div class="relative">
							{#if i % 2 === 1}
								<div class="absolute -translate-x-[calc(50%-2px)] text-sm whitespace-nowrap">
									{10 * i} min
								</div>
							{/if}
						</div>
					{/each}
				</div>
			</div>

			<div class="flex h-[120px] shrink-0 flex-col justify-around text-left text-xs font-light">
				<div>Heavy</div>
				<div>Medium</div>
				<div>Light</div>
			</div>
		</div>
	</div>
{/if}
