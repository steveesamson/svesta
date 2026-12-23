// The docs, one folder per release: src/doc-versions/v<x.y.z>/docs.md.
// A release never edits an older folder; it adds a new one (scripts/docs-version.mjs).
import type { Component } from 'svelte';

const pages = import.meta.glob<{ default: Component }>('./v*/docs.md');

const parse = (version: string) => version.slice(1).split('.').map(Number);

/** Newest first. */
const compare = (a: string, b: string) => {
	const [x, y] = [parse(a), parse(b)];
	for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
	return 0;
};

const byVersion = new Map(
	Object.entries(pages).map(([path, load]) => [path.split('/')[1], load] as const)
);

/** Every docs version, e.g. `v1.2.0`, newest first. */
export const versions = [...byVersion.keys()].sort(compare);

/** The newest docs version, shown at the site's root. */
export const latest = versions[0];

export const isVersion = (version: string) => byVersion.has(version);

/** The docs page component of a version. */
export const loadDocs = async (version: string) => (await byVersion.get(version)!()).default;
