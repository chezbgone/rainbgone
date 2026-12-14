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
		label?: string;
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
	const readings = $derived(series.map((s) => hours.map(s.value).filter(Number.isFinite)));
	const bounds = $derived(niceBounds(readings.flat(), { fromZero, minRange, max }));

	const descriptionId = $props.id();
	const description = $derived(
		readings
			.map((values, i) => {
				const name = series[i].label ?? label;
				if (!values.length) return `${name} unavailable.`;
				const low = Math.min(...values);
				const high = Math.max(...values);
				const suffix = unit === '°' ? '°F' : unit;
				const format = (value: number) => number(value, Number.isInteger(value) ? 0 : 1, suffix);
				const range = low === high ? format(low) : `${format(low)} to ${format(high)}`;
				return `${name} ${range}.`;
			})
			.join(' ')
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
		<h3
			class="sticky left-0 mb-1 w-[100cqw] text-center text-xl font-medium text-neutral-600 sm:text-2xl"
		>
			{label}
		</h3>
		<div class="grid">
			<svg
				viewBox="0 0 {width} {height}"
				preserveAspectRatio="none"
				class="col-start-1 row-start-1 h-auto min-h-28 w-full"
				role="img"
				aria-label="{label} chart"
				aria-describedby={descriptionId}
			>
				<desc id={descriptionId}>{description}</desc>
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

			<div
				aria-hidden="true"
				class="pointer-events-none sticky left-0 col-start-1 row-start-1 w-[100cqw]"
			>
				{#each bounds.ticks as tick (tick)}
					<span
						class="absolute left-1 -translate-y-1/2 bg-white/85 px-0.5 text-xs whitespace-nowrap text-neutral-500 sm:text-sm"
						style="top: {(yScale(tick) / height) * 100}%"
					>
						{number(tick)}{unit}
					</span>
				{/each}
			</div>
		</div>
		<div aria-hidden="true" class="mt-1 text-neutral-500">
			<HourLabels {hours} {timezone} />
		</div>
	</div>
{/if}
