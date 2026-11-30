<script lang="ts">
	import PrecipitationTotal from '$lib/common/PrecipitationTotal.svelte';
	import { formatHourMinute } from '$lib/common/time';
	import type { DailyDatum } from '$lib/Forecast/types';

	interface Props {
		day: DailyDatum;
		timezone: string;
	}

	let { day, timezone }: Props = $props();
</script>

<div class="flex flex-wrap items-end justify-center gap-x-12 gap-y-4 text-base">
	<!-- High / low temperature -->
	<div class="flex items-end">
		<span class="flex items-baseline gap-1">
			<span class="text-2xl font-medium">{Math.round(day.temperatureMin)}°</span>
			<span class="text-sm">{formatHourMinute(day.temperatureMinTime, timezone)}</span>
		</span>
		<span class="mx-1 text-xl">→</span>
		<span class="flex items-baseline gap-1">
			<span class="text-2xl font-medium">{Math.round(day.temperatureMax)}°</span>
			<span class="text-sm">{formatHourMinute(day.temperatureMaxTime, timezone)}</span>
		</span>
	</div>

	<!-- Sun times -->
	<div class="flex items-center gap-4">
		<span class="flex items-baseline gap-1">
			<img src="/sunrise.png" width="28" height="30" alt="Sunrise" />
			<span>{formatHourMinute(day.sunriseTime, timezone)}</span>
		</span>
		<span class="flex items-baseline gap-1">
			<img src="/sunset.png" width="28" height="30" alt="Sunset" />
			<span>{formatHourMinute(day.sunsetTime, timezone)}</span>
		</span>
	</div>

	<PrecipitationTotal amount={day.precipAccumulation} />
</div>
