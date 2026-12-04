<script lang="ts">
	import type { PageProps } from './$types';
	import Forecast from '$lib/Forecast/Forecast.svelte';

	let { data }: PageProps = $props();
</script>

<Forecast location={data.location} forecast={data.forecast} loadedAt={data.loadedAt} />
