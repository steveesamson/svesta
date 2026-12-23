// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { allows, bumpBetween, increment, maxBump } from './semver.mjs';
import { breakingCommits, classifyChanges, isDocFile } from './changes.mjs';

describe('semver', () => {
	it('increments each level', () => {
		expect(increment('1.0.4', 'patch')).toBe('1.0.5');
		expect(increment('1.0.4', 'minor')).toBe('1.1.0');
		expect(increment('1.0.4', 'major')).toBe('2.0.0');
	});

	it('only allows a bump at least as large as the minimum', () => {
		expect(allows('major', 'minor')).toBe(true);
		expect(allows('minor', 'minor')).toBe(true);
		expect(allows('patch', 'minor')).toBe(false);
		expect(allows('minor', 'major')).toBe(false);
	});

	it('finds the bump between two versions', () => {
		expect(bumpBetween('1.0.4', '1.1.0')).toBe('minor');
		expect(bumpBetween('1.0.4', '2.0.0')).toBe('major');
		expect(bumpBetween('1.0.4', '1.0.6')).toBeNull();
		expect(maxBump('patch', 'major')).toBe('major');
	});
});

describe('classifyChanges', () => {
	it('treats docs, the docs site and the demo as documentation', () => {
		expect(isDocFile('README.md')).toBe(true);
		expect(isDocFile('docs/index.html')).toBe(true);
		expect(isDocFile('src/routes/+page.md')).toBe(true);
		expect(isDocFile('src/doc-versions/v1.2.0/docs.md')).toBe(true);
		expect(isDocFile('src/doc-versions/index.ts')).toBe(true);
		expect(isDocFile('src/lib/store.svelte.ts')).toBe(false);
	});

	it('is docs-only when the rest only changed formatting', async () => {
		const result = await classifyChanges([
			{ path: 'README.md', status: 'modified' },
			{
				path: 'src/lib/utils.ts',
				status: 'modified',
				before: 'export const a = "x"\n',
				after: "export const a = 'x';\n"
			}
		]);

		expect(result).toMatchObject({ docsOnly: true, formatting: ['src/lib/utils.ts'] });
	});

	it('is not docs-only when code changed', async () => {
		const result = await classifyChanges([
			{
				path: 'src/lib/utils.ts',
				status: 'modified',
				before: "export const a = 'x';\n",
				after: "export const a = 'y';\n"
			},
			{ path: 'src/lib/new.ts', status: 'added', after: 'export {};\n' }
		]);

		expect(result).toMatchObject({
			docsOnly: false,
			other: ['src/lib/utils.ts', 'src/lib/new.ts']
		});
	});
});

describe('breakingCommits', () => {
	it('finds BREAKING lines and conventional "!" subjects', () => {
		const found = breakingCommits([
			{ sha: 'a', message: 'Change instance()\n\nBREAKING: beforeSend no longer sticks' },
			{ sha: 'b', message: 'feat(store)!: drop find()' },
			{ sha: 'c', message: 'Fix typo in BREAKING section of docs' }
		]);

		expect(found.map((c) => [c.sha, c.note])).toEqual([
			['a', 'beforeSend no longer sticks'],
			['b', 'feat(store)!: drop find()']
		]);
	});
});
