<script lang="ts">
	import { onMount, type ComponentProps } from 'svelte';
	import type Map from './Map.svelte';

	let props: ComponentProps<typeof Map> = $props();
	let MapComponent: typeof Map | null = $state(null);
	let placeholder = $state<HTMLDivElement>();

	onMount(() => {
		let observer: IntersectionObserver | undefined;
		let started = false;
		let disposed = false;

		async function loadMap() {
			if (started || disposed) return;
			started = true;
			observer?.disconnect();
			const module = await import('./Map.svelte');
			if (!disposed) MapComponent = module.default;
		}

		if (typeof IntersectionObserver === 'undefined') {
			void loadMap();
		} else {
			observer = new IntersectionObserver(
				(entries) => {
					if (entries.some((entry) => entry.isIntersecting)) void loadMap();
				},
				{ rootMargin: '300px 0px' }
			);
			observer.observe(placeholder!);
		}

		return () => {
			disposed = true;
			observer?.disconnect();
		};
	});
</script>

{#if MapComponent}
	<MapComponent {...props} />
{:else}
	<div
		bind:this={placeholder}
		class="relative max-h-[800px] min-h-[350px] w-full bg-neutral-200 after:block after:pt-[35%]"
	></div>
{/if}
