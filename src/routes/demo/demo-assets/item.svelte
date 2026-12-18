<script lang="ts">
	import type { User } from './types.js';

	let { avatar, first_name, last_name, email }: User = $props();
</script>

<li
	class="flex items-center gap-3 rounded-box border border-base-300 bg-base-100 p-3 transition-colors hover:bg-base-300/40"
>
	<div class="avatar">
		<div class="w-14 rounded-full ring-2 ring-primary ring-offset-2 ring-offset-base-100">
			<img src={avatar} alt="user avatar" loading="lazy" />
		</div>
	</div>
	<div class="flex min-w-0 flex-col">
		<strong class="truncate">{first_name} {last_name}</strong>
		<span class="truncate text-sm text-base-content/60">{email}</span>
	</div>
</li>
