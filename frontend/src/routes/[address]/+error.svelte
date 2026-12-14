<script lang="ts">
	import { page } from '$app/state';

	const address = $derived(page.params.address?.trim());
</script>

<svelte:head>
	<title>Location search | rainbgone</title>
</svelte:head>

<main class="mx-auto max-w-xl space-y-2 px-4 py-8 text-center">
	<h1 class="text-2xl font-bold">
		{address ? `No forecast for “${address}”` : 'Location required'}
	</h1>
	<p>{page.error?.message}</p>
	<p>Use the search box above to try another location.</p>
</main>
