<script lang="ts">
	import { resolve } from '$app/paths';
	import { latest } from '../../doc-versions/index.js';

	const { data } = $props();
</script>

{#if data.version !== latest}
	<div role="note" class="not-prose alert mb-8 alert-warning">
		<span>
			These are the docs for svesta {data.version}. The latest release is
			<a class="link font-semibold" href={resolve('/[[version]]', {})}>{latest}</a>.
		</span>
	</div>
{/if}

<!-- A fresh page per version: switching versions on the client must not keep the old one. -->
{#key data.version}
	<data.Docs />
{/key}
