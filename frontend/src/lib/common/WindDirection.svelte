<script lang="ts">
	let { bearing }: { bearing?: number | null } = $props();
</script>

{#if bearing != null && Number.isFinite(bearing)}
	<!-- The bearing is where the wind comes from. Point the arrow where it blows. -->
	<svg
		class="ml-0.5 inline-block size-4 align-text-bottom"
		viewBox="0 0 24 24"
		style="transform: rotate({bearing + 180}deg)"
		role="img"
		fill="none"
		stroke="currentColor"
		stroke-width="1.25"
		stroke-linecap="round"
		stroke-linejoin="round"
	>
		<title>Wind from {Math.round(bearing)}°</title>
		<line x1="12" y1="20" x2="12" y2="4" />
		<polyline points="6 10 12 4 18 10" />
	</svg>
{/if}
