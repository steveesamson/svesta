<script lang="ts">
	import type { StoreResult, StoreProps, StoreState, Store } from '$lib/types/index.js';
	import { useStore } from '$lib/store.svelte.js';
	import { resultTransformer } from './demo-assets/transformer.js';
	import Loader from '$lib/components/block-loader.svelte';
	import Resource from '$lib/components/resource.svelte';
	import UserList from './demo-assets/users.svelte';
	import type { IngressType, User } from './demo-assets/types.js';

	type ViewData = { data: StoreState<User> };
	const { data }: ViewData = $props();

	const users = $derived.by<Store<User>>(() => {
		const usersProps: StoreProps<User> = {
			resultTransformer,
			initData: data,
			queryTransformer(raw: IngressType) {
				return raw;
			}
		};
		return useStore<User>('/users', usersProps);
	});
</script>

{#snippet resolve({ data, page, pages, loading, error }: StoreResult<User>)}
	{#if data}
		<UserList users={data} />
	{/if}

	{#if loading}
		<Loader text="Wait a sec..." />
	{/if}

	{#if error}
		<div role="alert" class="alert alert-error">Error: {error}</div>
	{/if}

	{#if data}
		<div class="mt-4 flex flex-wrap justify-center gap-2">
			<button class="btn btn-outline" onclick={users.prev} disabled={page === 1}>
				Previous page
			</button>
			<button class="btn btn-outline" onclick={users.next} disabled={page === pages}>
				Next page
			</button>
			<button class="btn btn-primary" onclick={users.more} disabled={page === pages}>
				More (append to view)
			</button>
		</div>
	{/if}
{/snippet}

<h1><strong>svesta</strong> demo</h1>
<section class="not-prose rounded-box border border-base-300 bg-base-200 p-4">
	<Resource store={users} {resolve} />
</section>

<style>
	/* Loader colours follow the site theme (daisyUI variables). */
	section {
		--loader-color: var(--color-primary);
		--loader-background: var(--color-base-100);
	}
</style>
