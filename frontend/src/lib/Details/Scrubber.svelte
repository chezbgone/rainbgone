<script lang="ts">
	import { clampXFraction, hourFromXFraction, hourXFraction } from './Charts/geometry';
	import { Spring, prefersReducedMotion } from 'svelte/motion';
	import { untrack, type Snippet } from 'svelte';
	import TimelineViewport from '$lib/common/TimelineViewport.svelte';
	import type { Forecast } from '$lib/Forecast/types';

	type HourlyDatum = Forecast['hourly']['data'][number];

	interface Props {
		hours: HourlyDatum[];
		timezone: string;
		children: Snippet<[number]>;
	}

	let { hours, timezone, children }: Props = $props();

	// The stripes, charts and scrubber place each hour at the same fraction of the
	// scrollable track, so the line stays aligned with both plots as they scroll.

	// Starting fraction: the current time's position if `hours` spans "now" (i.e. this is
	// today), otherwise centered. Read once per day (see the recenter effect below), so this
	// is a starting position, not a live clock.
	function initialFraction(hs: HourlyDatum[]): number {
		if (hs.length < 2) return 0.5;
		const now = Date.now() / 1000;
		const first = hs[0].time;
		const last = hs[hs.length - 1].time;
		// Only today's page spans the current instant; other days start centered.
		if (now < first || now > last) return 0.5;
		// Entries are uniformly hourly (the same assumption behind the i/(n-1) fraction
		// spacing elsewhere), so a fractional index is just elapsed hours since the first entry.
		const fractionalIndex = (now - first) / 3600;
		return clampXFraction(hourXFraction(fractionalIndex, hs.length), hs.length);
	}

	// precision is in the same units as the spring's value — since position lives in [0,1]
	// fraction space (not pixels), the default precision (0.01, tuned for pixel-scale values)
	// is ~1% of the container width and causes a visible final-frame jump. Lower it so the
	// spring's terminal step is sub-pixel instead.
	const position = new Spring(initialFraction(hours), {
		stiffness: 0.15,
		damping: 1,
		precision: 0.0001
	});
	let viewport = $state<HTMLDivElement>();
	let surface = $state<HTMLDivElement>();
	let dragPointer: number | undefined;

	function reveal(fraction: number) {
		if (viewport && surface) {
			viewport.scrollLeft = fraction * surface.offsetWidth - viewport.clientWidth / 2;
		}
	}

	function handleKeyDown(event: KeyboardEvent) {
		const last = hours.length - 1;
		let next: number;
		switch (event.key) {
			case 'ArrowLeft':
			case 'ArrowDown':
				next = Math.ceil(scrubbedHour) - 1;
				break;
			case 'ArrowRight':
			case 'ArrowUp':
				next = Math.floor(scrubbedHour) + 1;
				break;
			case 'Home':
				next = 0;
				break;
			case 'End':
				next = last;
				break;
			default:
				return;
		}
		event.preventDefault();
		const fraction = hourXFraction(Math.max(0, Math.min(last, next)), hours.length);
		position.set(fraction, { instant: true });
		reveal(fraction);
	}

	// Bring the starting hour into view on mount and when the day changes.
	const dayKey = $derived(hours[0]?.time);
	$effect(() => {
		dayKey;
		if (!viewport || !surface) return;
		untrack(() => {
			const f = initialFraction(hours);
			position.set(f, { instant: true });
			reveal(f);
		});
	});

	function updateFromPointer(e: PointerEvent) {
		const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
		if (!rect.width) return;
		const fraction = (e.clientX - rect.left) / rect.width;
		position.set(clampXFraction(fraction, hours.length), { instant: prefersReducedMotion.current });
	}

	function handlePointerDown(e: PointerEvent) {
		if (hours.length < 2 || e.pointerType === 'touch') return;
		dragPointer = e.pointerId;
		(e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
		updateFromPointer(e);
	}

	function handlePointerMove(e: PointerEvent) {
		if (e.pointerId === dragPointer) updateFromPointer(e);
	}

	function finishPointer(e: PointerEvent) {
		if (e.pointerId === dragPointer) dragPointer = undefined;
		// Native scrolling cancels the touch pointer. A tap can select an hour on release.
		if (e.type === 'pointerup' && e.pointerType === 'touch' && e.isPrimary && hours.length > 1) {
			updateFromPointer(e);
		}
	}

	const scrubberLeftPercent = $derived(position.current * 100);

	// Follow the rendered line. Remove floating point noise at whole hours so
	// keyboard steps and exact readings don't depend on the following hour.
	const scrubbedHour = $derived(
		Number(hourFromXFraction(position.current, hours.length).toFixed(10))
	);
	const clock = $derived(
		new Intl.DateTimeFormat('en-US', {
			timeZone: timezone,
			weekday: 'short',
			hour: 'numeric',
			minute: '2-digit',
			timeZoneName: 'short'
		})
	);
	const selectedTime = $derived.by(() => {
		const index = Math.floor(scrubbedHour);
		const start = hours[index].time;
		const end = hours[index + 1]?.time ?? start;
		return clock.format((start + (end - start) * (scrubbedHour - index)) * 1000);
	});
</script>

<TimelineViewport hourCount={hours.length} bind:viewport>
	<div
		bind:this={surface}
		class="relative select-none"
		onpointerdown={handlePointerDown}
		onpointermove={handlePointerMove}
		onpointerup={finishPointer}
		onpointercancel={finishPointer}
	>
		{#if hours.length > 1}
			<!-- Keep the charts outside the slider so their semantics remain accessible. -->
			<div
				role="slider"
				tabindex="0"
				aria-label="Hourly forecast time"
				aria-valuemin={0}
				aria-valuemax={hours.length - 1}
				aria-valuenow={scrubbedHour}
				aria-valuetext={selectedTime}
				onkeydown={handleKeyDown}
				onfocus={() => reveal(position.current)}
				class="peer pointer-events-none absolute inset-x-0 top-0 z-20 h-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-800"
			></div>
		{/if}
		<div
			class="pointer-events-none absolute inset-0 z-10 overflow-hidden peer-focus-visible:[&>div]:border-x-2 peer-focus-visible:[&>div]:border-sky-800"
		>
			<div
				class="absolute inset-y-0 flex w-8 -translate-x-1/2 justify-center bg-red-500/5"
				style="left: {scrubberLeftPercent}%"
			>
				<div class="w-px bg-red-400"></div>
			</div>
		</div>

		{@render children(scrubbedHour)}
	</div>
</TimelineViewport>
