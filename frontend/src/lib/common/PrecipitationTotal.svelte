<script lang="ts">
	let { amount }: { amount?: number | null } = $props();
</script>

{#if amount != null && Number.isFinite(amount) && amount > 0}
	<div class="flex items-baseline gap-1">
		<span class="font-medium">Precipitation</span>
		<span>{amount.toFixed(2)} in</span>
	</div>
{/if}
