<script lang="ts" generics="Layer extends string">
	interface Props {
		layers: readonly Layer[];
		selectedLayer: Layer;
		timelineLayer: Layer;
		displayedTime: number | null | undefined;
		loading: boolean;
		switchingLayer: boolean;
		frameError: string | undefined;
		timezone: string;
		canGoPrevious: boolean;
		canGoNext: boolean;
		onLayerChange: (layer: Layer) => void;
		onPrevious: () => void;
		onNext: () => void;
	}

	let {
		layers,
		selectedLayer,
		timelineLayer,
		displayedTime,
		loading,
		switchingLayer,
		frameError,
		timezone,
		canGoPrevious,
		canGoNext,
		onLayerChange,
		onPrevious,
		onNext
	}: Props = $props();

	const frameTimeFormatter = $derived(
		new Intl.DateTimeFormat(undefined, {
			timeZone: timezone,
			weekday: 'short',
			hour: 'numeric',
			minute: '2-digit'
		})
	);
</script>

{#snippet spinner(position: string)}
	<span
		aria-hidden="true"
		class={[
			'pointer-events-none absolute top-1/2 size-3 -translate-y-1/2 rounded-full border-2 border-neutral-300 border-t-neutral-700 motion-safe:animate-spin',
			position
		]}
	></span>
{/snippet}

<div class="shrink-0 border-y border-neutral-200 bg-neutral-100 text-neutral-800">
	<div
		class="flex flex-col items-center justify-center gap-x-6 gap-y-1 px-3 py-0.5 min-[26rem]:flex-row"
	>
		<div class="relative">
			<select
				aria-label="Map layer"
				class="block min-h-7 cursor-pointer appearance-none rounded bg-transparent py-0.5 pr-7 pl-3 text-xs font-semibold hover:bg-neutral-200 focus-visible:outline-2 focus-visible:outline-neutral-700 forced-colors:appearance-auto"
				value={selectedLayer}
				onchange={(event) => onLayerChange(event.currentTarget.value as Layer)}
			>
				{#each layers as layer (layer)}
					<option value={layer}>{layer}</option>
				{/each}
			</select>
			<span
				aria-hidden="true"
				class="pointer-events-none absolute top-1/2 right-3 size-2 -translate-y-2/3 rotate-45 border-r-2 border-b-2 forced-colors:hidden"
			></span>
			{#if switchingLayer}
				{@render spinner('-left-[3px]')}
			{/if}
			<span role="status" class="sr-only">{switchingLayer ? `Loading ${selectedLayer}` : ''}</span>
		</div>
		<div
			role="group"
			aria-label={`${timelineLayer} timeline`}
			class="grid w-full max-w-64 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1 min-[26rem]:w-auto min-[26rem]:grid-cols-[auto_minmax(9rem,auto)_auto]"
		>
			<button
				type="button"
				aria-label="Previous interval"
				class="flex size-7 cursor-pointer items-center justify-center rounded hover:bg-neutral-200 focus-visible:outline-2 focus-visible:outline-sky-700 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
				disabled={!canGoPrevious}
				onclick={onPrevious}
			>
				<span aria-hidden="true" class="size-2.5 translate-x-[3px] rotate-45 border-b-2 border-l-2"
				></span>
			</button>
			<div
				class="grid min-h-9 content-center px-3 text-center leading-tight min-[26rem]:px-5"
				aria-live="polite"
				aria-atomic="true"
			>
				<div class="relative grid justify-self-center">
					{#if displayedTime != null}
						<time
							class="text-sm font-semibold wrap-anywhere tabular-nums"
							datetime={new Date(displayedTime * 1000).toISOString()}
						>
							{frameTimeFormatter.format(displayedTime * 1000)}
						</time>
					{:else if displayedTime === null}
						<span class="text-sm font-semibold">Current</span>
					{/if}
					{#if loading && !switchingLayer}
						{@render spinner(displayedTime === undefined ? 'left-1/2 -translate-x-1/2' : '-left-5')}
						<span class="sr-only">Loading map data</span>
					{/if}
				</div>
				{#if frameError}
					<span class="text-xs wrap-anywhere text-neutral-600">{frameError}</span>
				{/if}
			</div>
			<button
				type="button"
				aria-label="Next interval"
				class="flex size-7 cursor-pointer items-center justify-center rounded hover:bg-neutral-200 focus-visible:outline-2 focus-visible:outline-sky-700 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
				disabled={!canGoNext}
				onclick={onNext}
			>
				<span aria-hidden="true" class="size-2.5 -translate-x-[3px] rotate-45 border-t-2 border-r-2"
				></span>
			</button>
		</div>
	</div>
</div>
