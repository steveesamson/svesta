<script lang="ts">
	import type { User } from './types.js';
	import Item from './item.svelte';
	type Props = { users: User[] };
	let { users }: Props = $props();
</script>

<ul class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
	{#if users}
		{#each users as user (user.id)}
			<Item {...user} />
		{/each}
	{/if}
</ul>
