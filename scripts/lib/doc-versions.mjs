// The docs, one folder per release: src/doc-versions/v<x.y.z>/docs.md.
// A released folder is never edited; the next release gets a folder of its own.
import { parse } from './semver.mjs';

export const DOC_VERSIONS_DIR = 'src/doc-versions';

/**
 * The docs page of a version.
 * @param {string} version without the `v`
 */
export const docsPagePath = (version) => `${DOC_VERSIONS_DIR}/v${version}/docs.md`;

/**
 * Oldest first.
 * @param {string} a
 * @param {string} b
 */
export const compareVersions = (a, b) => {
	const [x, y] = [parse(a), parse(b)];
	for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
	return 0;
};

/**
 * The newest version that has docs.
 * @param {string[]} existing versions that have a folder, without the `v`
 */
export const newestVersion = (existing) => {
	if (existing.length === 0) throw new Error('No docs version found in src/doc-versions/.');
	return [...existing].sort(compareVersions).at(-1);
};

/**
 * What to do so that `version` has a docs folder.
 *
 * - Its folder exists: nothing.
 * - With `released` (the last released version): one folder newer than it is a draft for the
 *   coming release, started under another number (e.g. v1.2.1 when the release is v1.3.0).
 *   Rename that one. Two or more drafts are an error: a person picks one.
 * - Otherwise copy the newest folder, so the old one is kept as it is.
 *
 * @param {string[]} existing versions that have a folder, without the `v`
 * @param {string} version the version that needs one
 * @param {string} [released]
 * @returns {{ action: 'none' } | { action: 'copy' | 'rename', from: string }}
 */
export const planDocsVersion = (existing, version, released) => {
	parse(version);
	if (existing.includes(version)) return { action: 'none' };
	if (existing.length === 0) throw new Error('No docs version to start from.');
	const sorted = [...existing].sort(compareVersions);
	if (released) {
		const drafts = sorted.filter((v) => compareVersions(v, released) > 0);
		if (drafts.length > 1) {
			throw new Error(
				`Several unreleased docs versions (${drafts.join(', ')}); keep one for v${version}.`
			);
		}
		if (drafts.length === 1) return { action: 'rename', from: drafts[0] };
	}
	const from = sorted[sorted.length - 1];
	if (compareVersions(from, version) > 0) {
		throw new Error(`v${version} is older than the newest docs version, v${from}.`);
	}
	return { action: 'copy', from };
};

/**
 * Where `pnpm docs:sync` writes README.md: the newest docs folder. It may only change that
 * folder while it is a draft, newer than package.json's version (the last release). A
 * released folder is read-only: README changes after a release go into the next version's.
 *
 * @param {string[]} existing versions that have a folder, without the `v`
 * @param {string} packageVersion package.json's version
 * @returns {{ version: string, draft: boolean }}
 */
export const syncTarget = (existing, packageVersion) => {
	const version = /** @type {string} */ (newestVersion(existing));
	return { version, draft: compareVersions(version, packageVersion) > 0 };
};
