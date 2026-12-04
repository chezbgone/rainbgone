<script lang="ts">
	import type { Snippet } from 'svelte';
	import Measurement from '$lib/common/Measurement.svelte';
	import WindDirection from '$lib/common/WindDirection.svelte';
	import type { Forecast } from './Forecast/types';

	interface Props {
		currently: Forecast['currently'];
		daily: Forecast['daily'];
		advisories?: Snippet;
	}

	let { currently, daily, advisories }: Props = $props();

	// Pirate Weather can return 'thunderstorm', which we don't have an icon for yet.
	const currentIcon = $derived(currently.icon === 'thunderstorm' ? 'rain' : currently.icon);
</script>

<div class="flex flex-wrap justify-center gap-x-4 gap-y-1 bg-neutral-100 px-4 py-2 text-sm">
	<Measurement label="Wind">
		{currently.windSpeed.toFixed(1)} mph
		<WindDirection bearing={currently.windBearing} />
	</Measurement>
	<Measurement label="Humidity">
		{currently.humidity * 100}%
	</Measurement>
	<Measurement label="Dew Point">
		{currently.dewPoint.toFixed(1)}°
	</Measurement>
	<Measurement label="UV Index">
		{currently.uvIndex}
	</Measurement>
	<Measurement label="Visibility">
		{currently.visibility.toFixed(1)} mi
	</Measurement>
	<Measurement label="Pressure">
		{Math.round(currently.pressure)} mb
	</Measurement>
</div>

{@render advisories?.()}

<div class="mt-4 px-4 text-center">
	<div class="inline-flex items-center gap-2 sm:gap-4">
		<img
			width="84"
			height="84"
			src={`/weather-icons/${currentIcon}.png`}
			alt=""
			class="w-16 shrink-0 sm:w-[84px]"
		/>
		<div class="min-w-0">
			<div class="text-2xl leading-tight font-semibold wrap-anywhere sm:text-4xl/12">
				{Math.round(currently.temperature)}° {currently.summary}.
			</div>
			<div class="flex flex-wrap justify-center gap-x-2 text-sm sm:justify-start">
				<Measurement label="Feels Like">
					{Math.round(currently.apparentTemperature)}°
				</Measurement>
				<Measurement label="Low">
					{Math.round(daily.data[0].temperatureLow)}°
				</Measurement>
				<Measurement label="High">
					{Math.round(daily.data[0].temperatureHigh)}°
				</Measurement>
			</div>
		</div>
	</div>
</div>
