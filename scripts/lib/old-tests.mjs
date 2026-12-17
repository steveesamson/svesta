// Runs the test suite of a previous release against the current code. A test
// that passed then and fails now means behavior callers could rely on changed.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]s$/;
const TESTS_DIR = '/__tests__/';

/**
 * Where an old test file goes so it runs next to the current code without
 * replacing the current tests. Files in a __tests__ folder move to a sibling
 * __compat_tests__ folder (keeping their relative imports working); other test
 * files get a ".compat" infix.
 * @param {string} file
 */
export const compatPath = (file) =>
	file.includes(TESTS_DIR)
		? file.replace(TESTS_DIR, '/__compat_tests__/')
		: file.replace(TEST_FILE, '.compat.$1.ts');

/**
 * Files to copy from the old release: its test files, plus every file in its
 * __tests__ folders (helpers the tests import).
 * @param {string[]} files
 */
export const oldTestFiles = (files) =>
	files.filter(
		(file) => file.startsWith('src/') && (TEST_FILE.test(file) || file.includes(TESTS_DIR))
	);

/**
 * @param {string} ref
 * @returns {{ skipped: string } | { failed: string[], ran: number }}
 */
export const runOldTests = async (ref) => {
	const git = (/** @type {string[]} */ ...args) =>
		execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
	const files = oldTestFiles(git('ls-tree', '-r', '--name-only', ref, '--', 'src').split('\n'));
	const tests = files.filter((file) => TEST_FILE.test(file));
	if (tests.length === 0) return { skipped: `the release at ${ref} has no tests` };

	const written = [];
	const report = path.resolve('.release-tmp/old-tests.json');
	try {
		for (const file of files) {
			const target = compatPath(file);
			await mkdir(path.dirname(target), { recursive: true });
			await writeFile(target, git('show', `${ref}:${file}`));
			written.push(target);
		}
		await mkdir(path.dirname(report), { recursive: true });
		try {
			execFileSync(
				'pnpm',
				[
					'exec',
					'vitest',
					'--run',
					'--reporter=json',
					`--outputFile=${report}`,
					...tests.map(compatPath)
				],
				{ stdio: 'ignore' }
			);
		} catch {
			// vitest exits non-zero when a test fails; the report says which.
		}
		const result = JSON.parse(await readFile(report, 'utf8'));
		/** @type {string[]} */
		const failed = [];
		for (const suite of result.testResults ?? []) {
			for (const test of suite.assertionResults ?? []) {
				if (test.status === 'failed') failed.push(test.fullName);
			}
			if (suite.status === 'failed' && !(suite.assertionResults ?? []).length) {
				failed.push(`${path.relative(process.cwd(), suite.name)} (could not run)`);
			}
		}
		return { failed, ran: result.numTotalTests ?? 0 };
	} finally {
		const dirs = new Set(written.filter((f) => f.includes('/__compat_tests__/')).map(path.dirname));
		for (const dir of dirs) await rm(dir, { recursive: true, force: true });
		for (const file of written) await rm(file, { force: true });
		await rm(report, { force: true });
	}
};
