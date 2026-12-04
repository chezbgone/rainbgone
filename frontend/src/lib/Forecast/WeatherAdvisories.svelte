<script lang="ts">
	import type { WeatherAlert } from './types';

	interface Props {
		alerts?: WeatherAlert[];
		timezone: string;
		loadedAt: number;
	}

	const NO_EXPIRATION = -999;
	const MAX_TIMEOUT_MS = 2_147_483_647;
	let { alerts, timezone, loadedAt }: Props = $props();
	let checkedAt = $state(0);
	const activeAlerts = $derived.by(() => {
		const now = Math.max(loadedAt, checkedAt);
		return alerts?.filter(({ expires }) => expires === NO_EXPIRATION || expires * 1000 > now) ?? [];
	});
	const expiryFormat = $derived(
		new Intl.DateTimeFormat('en-US', {
			timeZone: timezone,
			weekday: 'short',
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit',
			timeZoneName: 'short'
		})
	);

	$effect(() => {
		const expirations = alerts?.map(({ expires }) => expires * 1000) ?? [];
		let timeout: ReturnType<typeof setTimeout> | undefined;
		const updateClock = () => {
			const now = Math.max(loadedAt, Date.now());
			checkedAt = now;
			const next = Math.min(...expirations.filter((expires) => expires > now));
			if (Number.isFinite(next)) {
				timeout = setTimeout(updateClock, Math.min(next - now, MAX_TIMEOUT_MS));
			}
		};
		updateClock();
		return () => clearTimeout(timeout);
	});

	function officialAlertUrl(uri: string) {
		try {
			const url = new URL(uri);
			if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
		} catch {
			// Some alerts have no usable source link.
		}
	}
</script>

{#if activeAlerts.length}
	<section aria-label="Weather advisories" class="mx-auto mt-4 grid max-w-[46rem] gap-2 px-4">
		{#each activeAlerts as alert (alert)}
			{@const href = officialAlertUrl(alert.uri)}
			<details class="group rounded-lg border border-amber-300 bg-amber-50 text-amber-950">
				<summary
					class="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-[inherit] px-3 py-2 hover:bg-amber-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-800 [&::-webkit-details-marker]:hidden"
				>
					<span
						aria-hidden="true"
						class="grid size-6 shrink-0 place-items-center rounded-sm bg-amber-200 text-sm leading-none font-bold"
						>!</span
					>
					<span class="min-w-0 flex-1 wrap-anywhere">
						<span class="block leading-tight font-bold">{alert.title}</span>
						{#if alert.expires !== NO_EXPIRATION}
							<span class="mt-0.5 block text-xs text-amber-900">
								Expires <time datetime={new Date(alert.expires * 1000).toISOString()}
									>{expiryFormat.format(alert.expires * 1000)}</time
								>
							</span>
						{/if}
					</span>
					<span
						aria-hidden="true"
						class="mr-1 size-2 shrink-0 rotate-45 border-r-2 border-b-2 group-open:rotate-225"
					></span>
				</summary>
				<div class="grid gap-3 border-t border-amber-200 px-3 py-3 text-sm wrap-anywhere sm:px-4">
					{#if alert.regions?.length}
						<p><strong>Affected areas</strong> {alert.regions.join(', ')}</p>
					{/if}
					{#if alert.description}
						<p class="whitespace-pre-line">{alert.description}</p>
					{/if}
					{#if href}
						<a
							{href}
							target="_blank"
							rel="noopener noreferrer"
							class="w-fit rounded-sm font-bold underline underline-offset-2 hover:text-amber-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-800"
						>
							View official alert <span aria-hidden="true">↗</span>
						</a>
					{/if}
				</div>
			</details>
		{/each}
	</section>
{/if}
