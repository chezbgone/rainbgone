<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		hourCount: number;
		viewport?: HTMLDivElement;
		children: Snippet;
	}

	let { hourCount, viewport = $bindable(), children }: Props = $props();

	const hourWidthRem = 1.875;
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (The scroll region needs keyboard focus.) -->
<div
	bind:this={viewport}
	role="region"
	aria-label="Hourly forecast timeline"
	tabindex="0"
	class="@container overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-700"
>
	<div style:min-width={`${Math.max(0, hourCount - 1) * hourWidthRem}rem`}>
		{@render children()}
	</div>
</div>
