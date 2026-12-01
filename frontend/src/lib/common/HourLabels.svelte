<script lang="ts">
	import { formatUnixTime } from './time';
	import type { Forecast } from '../Forecast/types';

	interface Props {
		hours: Forecast['hourly']['data'];
		timezone: string;
		showTemperature?: boolean;
	}

	let { hours, timezone, showTemperature = false }: Props = $props();
</script>

<div class={['relative text-xs', showTemperature ? 'h-12' : 'h-4']}>
	{#each hours as hour, i (hour.time)}
		{@const last = i === hours.length - 1}
		{#if i % 2 === 0 && (showTemperature || !last)}
			<div
				class={[
					'absolute top-0 whitespace-nowrap',
					last ? '-translate-x-full' : i > 0 && '-translate-x-1/2'
				]}
				style:left={`${(i / (hours.length - 1)) * 100}%`}
			>
				<div data-testid={showTemperature ? 'timeline-hour-label' : undefined}>
					{formatUnixTime(hour.time, timezone)}
				</div>
				{#if showTemperature}
					<div class="text-lg font-light">
						{Math.round(hour.temperature)}°
					</div>
				{/if}
			</div>
		{/if}
	{/each}
</div>
