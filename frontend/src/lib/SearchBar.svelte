<script lang="ts">
	import { goto } from '$app/navigation';

	interface Props {
		defaultAddress: string;
		back?: string | null;
	}

	let props: Props = $props();
	let address: string = $derived(props.defaultAddress);

	async function onSubmit(event: Event) {
		event.preventDefault();
		if (!address.trim()) {
			return;
		}
		goto(`/${encodeURIComponent(address.trim())}`);
	}
</script>

<nav
	class="relative flex flex-col items-center gap-2 bg-neutral-200 px-4 py-2 sm:flex-row sm:justify-center"
>
	{#if props.back}
		<a
			href={props.back}
			class="self-start text-sky-600 hover:underline sm:absolute sm:top-1/2 sm:left-4 sm:-translate-y-1/2"
		>
			← Go Back
		</a>
	{/if}
	<form onsubmit={onSubmit} class="w-full sm:w-2/5">
		<input
			type="text"
			aria-label="Search for a location"
			placeholder="City, postal code or address"
			class="w-full rounded-full bg-white px-4 text-center text-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
			bind:value={address}
		/>
	</form>
</nav>
