<script lang="ts">
	import { clampXFraction, hourFromXFraction, hourXFraction } from './Charts/geometry';
	import { Spring } from 'svelte/motion';
	import { untrack, type Snippet } from 'svelte';
	import TimelineViewport from '$lib/common/TimelineViewport.svelte';
	import type { Forecast } from '$lib/Forecast/types';

	type HourlyDatum = Forecast['hourly']['data'][number];

	interface Props {
		hours: HourlyDatum[];
		children: Snippet<[number]>;
	}

	let { hours, children }: Props = $props();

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

	let targetFraction = $state(initialFraction(hours));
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

	// Follow the pointer's target fraction with spring friction.
	$effect(() => {
		position.target = targetFraction;
	});

	// Bring the starting hour into view on mount and when the day changes.
	const dayKey = $derived(hours[0]?.time);
	$effect(() => {
		dayKey;
		const scrollport = viewport;
		const track = surface;
		if (!scrollport || !track) return;
		untrack(() => {
			const f = initialFraction(hours);
			targetFraction = f;
			position.set(f, { instant: true });
			scrollport.scrollLeft = f * track.offsetWidth - scrollport.clientWidth / 2;
		});
	});

	function updateFromPointer(e: PointerEvent) {
		const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
		const fraction = (e.clientX - rect.left) / rect.width;
		targetFraction = clampXFraction(fraction, hours.length);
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

	// The fractional hour the line is currently drawn over, derived from the spring's rendered
	// position (not the raw pointer target) so it stays visually tied to where the line
	// actually is. Un-rounded so children can interpolate between the bracketing hours.
	const scrubbedHour = $derived(hourFromXFraction(position.current, hours.length));
</script>

<!-- Known a11y gap: this drag region is pointer-only. There's no keyboard/slider semantics
     yet (role="slider", aria-valuemin/max/now, ArrowLeft/Right to step by an hour), so keyboard
     and screen-reader users can't move the scrubber — InstantDetails stays at the centered hour
     for them. TODO: add slider semantics + arrow-key handling. -->
<TimelineViewport hourCount={hours.length} bind:viewport>
	<div
		bind:this={surface}
		class="relative select-none"
		onpointerdown={handlePointerDown}
		onpointermove={handlePointerMove}
		onpointerup={finishPointer}
		onpointercancel={finishPointer}
	>
		<div class="pointer-events-none absolute inset-0 z-10 overflow-hidden">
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
