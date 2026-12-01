<script lang="ts">
	import HourLabels from './HourLabels.svelte';
	import TimelineViewport from './TimelineViewport.svelte';
	import type { Forecast } from '../Forecast/types';
	import type { Weather } from './weather';
	import { classifyWeather, weatherInfo } from './weather';

	interface Props {
		hours: Forecast['hourly']['data'];
		timezone: string;
		embedded?: boolean;
	}

	interface Stripe {
		width: number;
		weather: Weather;
	}

	let { hours, timezone, embedded = false }: Props = $props();

	const stripes: Stripe[] = $derived.by(() => {
		const acc: Stripe[] = [];
		let currentStripe: Stripe | undefined;
		// The last entry is the closing boundary tick, not a full hour period.
		for (const hour of hours.slice(0, -1)) {
			const weather = classifyWeather(hour.precipIntensity, hour.precipType, hour.cloudCover);
			if (currentStripe?.weather === weather) {
				currentStripe.width++;
			} else {
				currentStripe = { width: 1, weather };
				acc.push(currentStripe);
			}
		}
		return acc;
	});
</script>

{#snippet strip()}
	<div class="text-center">
		<div class="flex h-10 w-full">
			{#each stripes as stripe}
				{@const weather = weatherInfo[stripe.weather]}
				<div
					style:flex-grow={stripe.width}
					style:background-color={weather.color}
					class="flex h-full min-w-0 basis-0 items-center justify-center text-sm first:rounded-l last:rounded-r"
					class:text-neutral-800={weather.labelInfo.darkText}
					class:text-shadow-[1px_1px_0_rgba(255,255,255,0.2)]={weather.labelInfo.darkText}
					class:text-white={!weather.labelInfo.darkText}
					class:text-shadow-[1px_1px_0_rgba(0,0,0,0.2)]={!weather.labelInfo.darkText}
				>
					{#if stripe.width >= weather.labelInfo.requiredWidth}
						<span class="max-w-full truncate">{weather.labelInfo.text}</span>
					{/if}
				</div>
			{/each}
		</div>

		<!-- ticks -->
		<div class="mt-1 flex w-full justify-between">
			{#each hours as _}
				<span class="border-l border-neutral-400 odd:h-2 even:h-1"></span>
			{/each}
		</div>

		<HourLabels {hours} {timezone} showTemperature />
	</div>
{/snippet}

{#if hours.length < 2}
	<p class="my-4 text-center text-neutral-500">No hourly timeline is available.</p>
{:else if embedded}
	<div class="my-4">{@render strip()}</div>
{:else}
	<div class="mx-auto my-4 max-w-[800px]">
		<TimelineViewport hourCount={hours.length}>
			{@render strip()}
		</TimelineViewport>
	</div>
{/if}
