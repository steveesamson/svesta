<script lang="ts">
	import './layout.css';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { LayoutProps } from './$types.js';
	import Offline from '$lib/components/offline.svelte';
	import { latest, versions } from '../doc-versions/index.js';

	let { children, data }: LayoutProps = $props();

	// Route id of the current page, kept in sync as you navigate; marks the active nav link.
	const path = $derived(page.route.id);
	// The docs version on screen: the URL's, or the newest at `/` and on other pages.
	const version = $derived(page.params.version ?? latest);
	const onDocs = $derived(page.route.id === '/[[version]]');

	const showVersion = (event: Event & { currentTarget: HTMLSelectElement }) => {
		const next = event.currentTarget.value;
		if (next === latest) goto(resolve('/[[version]]', {}));
		else goto(resolve('/[[version]]', { version: next }));
	};
</script>

<header class="sticky top-0 z-30 border-b border-base-300 bg-base-100/90 backdrop-blur">
	<nav class="navbar mx-auto max-w-7xl gap-2 px-4">
		<a
			href={resolve('/[[version]]', {})}
			class="flex flex-1 items-baseline gap-2"
			aria-label="svesta home"
		>
			<span class="text-2xl font-bold tracking-tight">svesta</span>
		</a>
		<label class="flex items-center gap-1 text-sm">
			<span class="sr-only">Docs version</span>
			<select class="select w-auto select-sm" value={version} onchange={showVersion}>
				{#each versions as v (v)}
					<option value={v}>{v}{v === latest ? ' (latest)' : ''}</option>
				{/each}
			</select>
		</label>
		<ul class="menu menu-horizontal gap-1 p-0">
			<li>
				<a
					href={resolve('/[[version]]', {})}
					class={[path === '/[[version]]' && 'menu-active']}
					aria-current={path === '/[[version]]' ? 'page' : undefined}
				>
					Home
				</a>
			</li>
			<li>
				<a
					href={resolve('/demo')}
					class={[path === '/demo' && 'menu-active']}
					aria-current={path === '/demo' ? 'page' : undefined}
				>
					Demo
				</a>
			</li>
		</ul>
	</nav>
</header>

<!-- The docs page lays out its own contents sidebar and article; other pages are one column. -->
<main class={['mx-auto px-4 py-10', onDocs ? 'max-w-7xl' : 'max-w-4xl']}>
	<Offline>
		<div role="alert" class="mb-6 alert alert-warning">You're offline.</div>
	</Offline>
	{#if onDocs}
		{@render children()}
	{:else}
		<!-- Typography for the markdown pages; live examples opt out with `not-prose`. -->
		<article class="prose max-w-none prose-headings:scroll-mt-20 prose-pre:rounded-box">
			{@render children()}
		</article>
	{/if}
</main>

<footer class="footer footer-center border-t border-base-300 p-6 text-sm text-base-content/60">
	<p>
		svesta v{data.version} ·
		<a class="link" href="https://github.com/steveesamson/svesta">GitHub</a>
	</p>
</footer>
