<script lang="ts">
	import './app.css';
	import Header from '$lib/Header.svelte';
	import SearchBar from '$lib/SearchBar.svelte';

	import { invalidateAll } from '$app/navigation';
	import { navigating, page } from '$app/state';

	let { children } = $props();

	const forecastTTL = 60_000;
	let refreshing = false;

	async function refreshForecast() {
		const { loadedAt } = page.data;
		if (document.visibilityState !== 'visible' || refreshing || navigating.to || loadedAt == null)
			return;
		if (Date.now() - loadedAt < forecastTTL) return;

		refreshing = true;
		try {
			await invalidateAll();
		} finally {
			refreshing = false;
		}
	}
</script>

<svelte:document onvisibilitychange={refreshForecast} />

<svelte:head>
	<title>Rainbgone</title>
</svelte:head>

<Header />
<SearchBar defaultAddress={page.data.formattedAddress ?? ''} back={page.data.links?.back} />
{@render children()}
