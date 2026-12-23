// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { docsPagePath, newestVersion, planDocsVersion, syncTarget } from './doc-versions.mjs';

describe('planDocsVersion', () => {
	it('does nothing when the version has docs', () => {
		expect(planDocsVersion(['1.2.0', '1.2.1'], '1.2.1')).toEqual({ action: 'none' });
	});

	it('copies the newest version, not the highest string', () => {
		expect(planDocsVersion(['1.9.0', '1.10.0'], '1.10.1')).toEqual({
			action: 'copy',
			from: '1.10.0'
		});
	});

	it('renames a draft started under another number at release', () => {
		expect(planDocsVersion(['1.2.0', '1.2.1'], '1.3.0', '1.2.0')).toEqual({
			action: 'rename',
			from: '1.2.1'
		});
	});

	it('copies at release when there is no draft', () => {
		expect(planDocsVersion(['1.2.0'], '1.2.1', '1.2.0')).toEqual({
			action: 'copy',
			from: '1.2.0'
		});
	});

	it('refuses several drafts', () => {
		expect(() => planDocsVersion(['1.2.0', '1.2.1', '1.3.0'], '2.0.0', '1.2.0')).toThrow(
			/Several unreleased/
		);
	});

	it('refuses a version older than the newest docs', () => {
		expect(() => planDocsVersion(['1.3.0'], '1.2.5')).toThrow(/older/);
	});

	it('refuses a version that is not x.y.z', () => {
		expect(() => planDocsVersion(['1.2.0'], '1.3')).toThrow(/x\.y\.z/);
	});
});

describe('syncTarget', () => {
	it('targets the newest version, read-only once it is released', () => {
		expect(syncTarget(['1.0.4', '1.2.0', '1.1.1'], '1.2.0')).toEqual({
			version: '1.2.0',
			draft: false
		});
	});

	it('may write a version newer than package.json, a draft for the next release', () => {
		expect(syncTarget(['1.2.0', '1.10.0'], '1.2.0')).toEqual({ version: '1.10.0', draft: true });
	});

	it('needs at least one docs version', () => {
		expect(() => newestVersion([])).toThrow(/No docs version/);
	});
});

describe('docsPagePath', () => {
	it('is the docs.md of the version folder', () => {
		expect(docsPagePath('1.2.0')).toBe('src/doc-versions/v1.2.0/docs.md');
	});
});
