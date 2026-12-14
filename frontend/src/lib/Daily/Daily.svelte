<script lang="ts">
	import Day from './Day.svelte';
	import type { Forecast } from '../Forecast/types';
	import { groupHoursByDate } from '$lib/common/hourly';
	import { formatDateKey } from '$lib/common/time';

	interface Props {
		daily: Forecast['daily'];
		hourlyFromMidnight: Forecast['hourlyFromMidnight'];
		lat: number;
		lng: number;
		timezone: string;
	}

	let { daily, hourlyFromMidnight, lat, lng, timezone }: Props = $props();

	const days = $derived(daily.data);
	const hoursByDate = $derived(groupHoursByDate(hourlyFromMidnight, timezone));

	const minTemp = $derived(Math.min(...days.map((d) => d.temperatureMin)));
	const maxTemp = $derived(Math.max(...days.map((d) => d.temperatureMax)));
</script>

<div class="mx-auto my-8 max-w-[832px] px-4 text-center">
	<div class="my-4 text-xl font-light wrap-anywhere">{daily.summary}</div>
	<div class="flex flex-col gap-2">
		{#each days.slice(0, 7) as day, i}
			<Day
				today={i === 0}
				daily={day}
				{minTemp}
				{maxTemp}
				hourly={hoursByDate.get(formatDateKey(day.time, timezone)) ?? []}
				{lat}
				{lng}
				{timezone}
			/>
		{/each}
	</div>
</div>
