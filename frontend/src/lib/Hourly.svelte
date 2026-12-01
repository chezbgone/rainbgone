<script lang="ts">
	import Stripes from '$lib/common/Stripes.svelte';
	import type { Forecast } from './Forecast/types';

	interface Props {
		hourly: Forecast['hourly'];
		timezone: string;
	}

	let { hourly, timezone }: Props = $props();
	const hours = $derived(hourly.data.slice(0, 25));
</script>

<div class="px-4">
	<div class="text-center text-xl font-light wrap-anywhere sm:text-2xl">
		{hourly.summary}
	</div>
	<Stripes {hours} {timezone} />
</div>
