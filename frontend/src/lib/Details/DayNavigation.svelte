<script lang="ts">
	import { formatWeekdayDate } from '$lib/common/time';

	interface Props {
		previous: string | null;
		previousLabel: string | null;
		next: string | null;
		nextLabel: string | null;
		time: number;
		timezone: string;
	}

	let { previous, previousLabel, next, nextLabel, time, timezone }: Props = $props();
</script>

<div
	class="mt-2 mb-6 grid grid-cols-2 items-baseline gap-x-4 gap-y-2 sm:mb-10 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-x-6"
>
	{#if previous}
		<a
			href={previous}
			class="col-start-1 row-start-2 wrap-anywhere text-sky-600 hover:underline sm:row-start-1 sm:text-right"
		>
			← {previousLabel}
		</a>
	{/if}
	<div
		class="col-span-2 col-start-1 row-start-1 text-center text-lg text-black sm:col-span-1 sm:col-start-2"
	>
		{formatWeekdayDate(time, timezone)}
	</div>
	{#if next}
		<a
			href={next}
			class="col-start-2 row-start-2 text-right wrap-anywhere text-sky-600 hover:underline sm:col-start-3 sm:row-start-1 sm:text-left"
		>
			{nextLabel} →
		</a>
	{/if}
</div>
