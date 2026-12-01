<script lang="ts">
	import Current from '$lib/Current.svelte';
	import Hourly from '$lib/Hourly.svelte';
	import Daily from '$lib/Daily/Daily.svelte';
	import LazyMap from '$lib/Map/LazyMap.svelte';
	import type { Forecast } from './types';
	import { classifyWeather, Weather } from '$lib/common/weather';
	import Minutely from '$lib/Minutely.svelte';

	interface Props {
		location: { lat: number; lng: number };
		forecast: Forecast;
	}

	let { forecast, location }: Props = $props();

	const precipitationSoon = $derived.by(() => {
		if (!forecast?.hourly?.data) return false;
		return forecast.hourly.data.slice(0, 12).some((hour) => {
			const weather = classifyWeather(hour.precipIntensity, hour.precipType, hour.cloudCover);
			return [
				Weather.Rain,
				Weather.LightRain,
				Weather.Snow,
				Weather.LightSnow,
				Weather.Sleet,
				Weather.LightSleet
			].includes(weather);
		});
	});
</script>

<Current currently={forecast.currently} daily={forecast.daily} />
<Minutely minutely={forecast.minutely} />
<Hourly hourly={forecast.hourly} timezone={forecast.timezone} />
<LazyMap {location} {precipitationSoon} timezone={forecast.timezone} />
<Daily
	daily={forecast.daily}
	hourlyFromMidnight={forecast.hourlyFromMidnight}
	lat={location.lat}
	lng={location.lng}
	timezone={forecast.timezone}
/>
