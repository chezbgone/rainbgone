<script lang="ts">
	import { onMount, type ComponentProps } from 'svelte';
	import type Map from './Map.svelte';

	let props: ComponentProps<typeof Map> = $props();
	let MapComponent: typeof Map | null = $state(null);

	onMount(async () => {
		MapComponent = (await import('./Map.svelte')).default;
	});
</script>

{#if MapComponent}
	<MapComponent {...props} />
{:else}
	<div
		class="relative max-h-[800px] min-h-[350px] w-full bg-neutral-200 after:block after:pt-[35%]"
	></div>
{/if}
