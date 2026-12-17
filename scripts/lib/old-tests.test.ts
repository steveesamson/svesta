// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { compatPath, oldTestFiles } from './old-tests.mjs';

describe('old tests', () => {
	it('picks test files and everything in __tests__ folders under src', () => {
		expect(
			oldTestFiles([
				'src/lib/__tests__/store.svelte.test.ts',
				'src/lib/__tests__/helpers.ts',
				'src/lib/utils.test.ts',
				'src/lib/utils.ts',
				'scripts/lib/semver-changes.test.ts'
			])
		).toEqual([
			'src/lib/__tests__/store.svelte.test.ts',
			'src/lib/__tests__/helpers.ts',
			'src/lib/utils.test.ts'
		]);
	});

	it('places them next to the current code without replacing current tests', () => {
		expect(compatPath('src/lib/__tests__/helpers.ts')).toBe('src/lib/__compat_tests__/helpers.ts');
		expect(compatPath('src/lib/utils.test.ts')).toBe('src/lib/utils.compat.test.ts');
	});
});
