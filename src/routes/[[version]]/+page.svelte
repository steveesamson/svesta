<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import { latest } from '../../doc-versions/index.js';

	const { data } = $props();

	type Sub = { id: string; title: string };
	type Section = { id: string; title: string; subs: Sub[]; nodes: Element[] };

	let docs = $state<HTMLElement>();
	let sections = $state.raw<Section[]>([]);
	let tocOpen = $state(false);

	const slugify = (text: string) =>
		text
			.toLowerCase()
			.replace(/[`'"]/g, '')
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '') || 'section';

	// Headings that start a section, and the headings listed under it in the contents.
	const SECTION = ['H2', 'H3'];
	const SUB = ['H4'];

	/**
	 * Splits the rendered markdown into one section per `##` and `###` heading (the text before
	 * the first one is the introduction), lists `####` headings under their section, and gives
	 * those headings ids for links. The page is rendered whole, so it still reads top to bottom
	 * without JavaScript.
	 */
	const split = (root: HTMLElement) => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to one split, never rendered
		const used = new Set<string>();
		const idFor = (heading: Element) => {
			const base = slugify(heading.textContent ?? '');
			let id = base;
			for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
			used.add(id);
			heading.id = id;
			return id;
		};
		const list: Section[] = [{ id: 'introduction', title: 'Introduction', subs: [], nodes: [] }];
		used.add('introduction');
		let titled = false; // the first `#` is the page's title, part of the introduction
		for (const node of root.children) {
			if (node.tagName === 'H1' && !titled) {
				titled = true;
			} else if (SECTION.includes(node.tagName)) {
				list.push({ id: idFor(node), title: node.textContent ?? '', subs: [], nodes: [] });
			} else if (SUB.includes(node.tagName)) {
				list.at(-1)!.subs.push({ id: idFor(node), title: node.textContent ?? '' });
			}
			list.at(-1)!.nodes.push(node);
		}
		return list.filter((section) => section.nodes.length);
	};

	// Re-split whenever a version's page is mounted.
	$effect(() => {
		void data.version;
		if (!docs) return;
		const root = docs;
		tick().then(() => (sections = split(root)));
	});

	// The section the URL's hash names, or holds (for a listed sub-heading); the first one otherwise.
	const target = $derived(decodeURIComponent(page.url.hash.slice(1)));
	const current = $derived(
		sections.find((s) => s.id === target || s.subs.some((sub) => sub.id === target)) ?? sections[0]
	);
	const index = $derived(current ? sections.indexOf(current) : -1);

	$effect(() => {
		if (!current) return;
		for (const section of sections) {
			for (const node of section.nodes) node.toggleAttribute('hidden', section !== current);
		}
		tocOpen = false;
		const heading = target && target !== current.id ? document.getElementById(target) : null;
		if (heading) heading.scrollIntoView();
		else window.scrollTo({ top: 0 });
	});
</script>

{#snippet toc()}
	<ul class="menu w-full p-0 text-sm [&_a]:whitespace-normal">
		{#each sections as section (section.id)}
			<li>
				<a
					href="#{section.id}"
					class={[section === current && 'menu-active']}
					aria-current={section === current ? 'page' : undefined}>{section.title}</a
				>
				{#if section === current && section.subs.length}
					<ul>
						{#each section.subs as sub (sub.id)}
							<li>
								<a href="#{sub.id}" class={[sub.id === target && 'font-semibold']}>{sub.title}</a>
							</li>
						{/each}
					</ul>
				{/if}
			</li>
		{/each}
	</ul>
{/snippet}

<div class="lg:grid lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-10">
	{#if sections.length}
		<!-- Wide screens: a sticky sidebar. -->
		<aside
			class="sticky top-20 hidden max-h-[calc(100vh-6rem)] self-start overflow-y-auto pr-2 lg:block"
			aria-label="Contents"
		>
			{@render toc()}
		</aside>
		<!-- Narrow screens: a collapsible list above the section. -->
		<details
			class="collapse-arrow collapse mb-6 border border-base-300 lg:hidden"
			bind:open={tocOpen}
		>
			<summary class="collapse-title font-semibold">Contents: {current?.title}</summary>
			<nav class="collapse-content" aria-label="Contents">{@render toc()}</nav>
		</details>
	{:else}
		<div></div>
	{/if}

	<div class="min-w-0">
		{#if data.version !== latest}
			<div role="note" class="alert mb-8 alert-warning">
				<span>
					These are the docs for svesta {data.version}. The latest release is
					<a class="link font-semibold" href={resolve('/[[version]]', {})}>{latest}</a>.
				</span>
			</div>
		{/if}

		<!-- Typography for the markdown page; live examples opt out with `not-prose`. -->
		<article
			bind:this={docs}
			class="prose max-w-none prose-headings:scroll-mt-20 prose-pre:rounded-box"
		>
			<!-- A fresh page per version: switching versions on the client must not keep the old one. -->
			{#key data.version}
				<data.Docs />
			{/key}
		</article>

		{#if index >= 0 && sections.length > 1}
			<nav
				class="mt-12 flex justify-between gap-4 border-t border-base-300 pt-6"
				aria-label="Pages"
			>
				{#if index > 0}
					<a class="btn btn-ghost" href="#{sections[index - 1].id}">← {sections[index - 1].title}</a
					>
				{:else}
					<span></span>
				{/if}
				{#if index < sections.length - 1}
					<a class="btn btn-ghost" href="#{sections[index + 1].id}">{sections[index + 1].title} →</a
					>
				{/if}
			</nav>
		{/if}
	</div>
</div>
