<script lang="ts">
	import {
		linearScale,
		niceBounds,
		splinePath,
		CHART_VIEW_WIDTH as width,
		CHART_VIEW_HEIGHT as height,
		CHART_MARGIN_TOP as marginTop,
		CHART_MARGIN_BOTTOM as marginBottom
	} from './geometry';
	import HourLabels from '$lib/common/HourLabels.svelte';
	import { number } from '$lib/common/format';
	import type { Forecast } from '$lib/Forecast/types';

	type HourlyDatum = Forecast['hourly']['data'][number];

	interface SeriesConfig {
		value: (h: HourlyDatum) => number;
		color: string;
	}

	interface Props {
		hours: HourlyDatum[];
		timezone: string;
		label: string;
		series: SeriesConfig[];
		unit: string;
		fromZero: boolean;
		minRange: number;
		max?: number;
	}

	let { hours, timezone, label, series, unit, fromZero, minRange, max }: Props = $props();

	// Edge-to-edge: hour 0 at x=0, the last hour at x=width. Matches Stripes' tick spacing
	// (index / (hourCount - 1)) so the scrubber overlay lines up across both components.
	const xScale = $derived(linearScale([0, hours.length - 1], [0, width]));

	// Time Machine's historical backfill for today's already-elapsed hours doesn't carry
	// every field the regular forecast does (e.g. precipProbability, humidity, uvIndex,
	// visibility are simply absent), which reads as undefined/NaN here. Filter those out of
	// the axis and the line so a metric with partial coverage still draws a partial line,
	// instead of one NaN coordinate invalidating the whole spline path.
	const bounds = $derived.by(() =>
		niceBounds(hours.flatMap((h) => series.map((s) => s.value(h))).filter(Number.isFinite), {
			fromZero,
			minRange,
			max
		})
	);

	const yScale = $derived(
		linearScale([bounds.min, bounds.max], [height - marginBottom, marginTop])
	);

	const paths = $derived(
		series.map((s) => ({
			color: s.color,
			d: splinePath(
				hours
					.map((h, i) => ({ x: xScale(i), y: yScale(s.value(h)) }))
					.filter((p) => Number.isFinite(p.y))
			)
		}))
	);
</script>

{#if hours.length > 1}
	<div>
		<h3 class="mb-1 text-center text-xl font-medium text-neutral-600 sm:text-2xl">{label}</h3>
		<div class="relative">
			<svg
				viewBox="0 0 {width} {height}"
				preserveAspectRatio="none"
				class="h-auto min-h-28 w-full"
				role="img"
				aria-label="{label} chart"
			>
				{#each bounds.ticks as tick (tick)}
					<line
						x1={0}
						x2={width}
						y1={yScale(tick)}
						y2={yScale(tick)}
						stroke="#e5e5e5"
						stroke-width="1"
					/>
				{/each}

				{#each paths as path (path.color)}
					<path
						d={path.d}
						fill="none"
						stroke={path.color}
						stroke-width="5"
						stroke-linecap="round"
						stroke-linejoin="round"
					/>
				{/each}
			</svg>

			<!-- Y-axis value labels as an HTML overlay (the plot itself is edge-to-edge, so
			     there's no SVG gutter for them). On wide viewports there's room outside
			     <main> to the left, so labels sit there, off the plot. Below that breakpoint
			     they fall back to overlaying above the gridlines so nothing clips. -->
			{#each bounds.ticks as tick (tick)}
				<span
					class="pointer-events-none absolute left-1 -translate-y-1/2 bg-white/85 px-0.5 text-xs whitespace-nowrap text-neutral-500 min-[960px]:right-full min-[960px]:left-auto min-[960px]:mr-2 sm:text-sm"
					style="top: {(yScale(tick) / height) * 100}%"
				>
					{number(tick)}{unit}
				</span>
			{/each}
		</div>
		<div class="mt-1 text-neutral-500">
			<HourLabels {hours} {timezone} />
		</div>
	</div>
{/if}
