// Works out the smallest version bump the changes since the last release allow,
// and fails if the requested bump is smaller.
//
//   node scripts/release-check.mjs --bump minor
//
// Options:
//   --bump <patch|minor|major>  the bump you want (required)
//   --base-version <x.y.z>      last release (default: latest svesta on npm)
//   --old-dist <dir>            that release's dist/ folder (default: from npm)
//   --summary <file>            append the Markdown report to this file
//
// Exit codes: 0 allowed, 1 bump too small, 2 could not check.
import { execFileSync } from 'node:child_process';
import { appendFile, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { compareApis } from './lib/api-compat.mjs';
import { breakingCommits, classifyChanges } from './lib/changes.mjs';
import { runOldTests } from './lib/old-tests.mjs';
import { allows, increment, isBump, maxBump } from './lib/semver.mjs';

const PACKAGE = 'svesta';
const EXCEPTIONS_FILE = '.release/compat-exceptions.json';
const TMP = path.resolve('.release-tmp');

const { values: args } = parseArgs({
	options: {
		bump: { type: 'string' },
		'base-version': { type: 'string' },
		'old-dist': { type: 'string' },
		summary: { type: 'string' }
	}
});

const run = (/** @type {string} */ cmd, /** @type {string[]} */ cmdArgs) =>
	execFileSync(cmd, cmdArgs, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
const git = (/** @type {string[]} */ ...cmdArgs) => run('git', cmdArgs);

/** The commit of a release: its tag, or the commit that set its version in package.json. */
const releaseRef = (/** @type {string} */ version) => {
	try {
		return git('rev-parse', '--verify', '--quiet', `refs/tags/v${version}^{commit}`);
	} catch {
		const commits = git('log', '--format=%H', `-S"version": "${version}"`, '--', 'package.json');
		return commits ? commits.split('\n').at(-1) : null;
	}
};

/** Accepted, reviewed exceptions for changes since `version`. */
const loadExceptions = async (/** @type {string} */ version) => {
	try {
		const all = JSON.parse(await readFile(EXCEPTIONS_FILE, 'utf8'));
		const forVersion = all[version] ?? {};
		return {
			api: forVersion.api ?? [],
			tests: forVersion.tests ?? [],
			commits: forVersion.commits ?? []
		};
	} catch {
		return { api: [], tests: [], commits: [] };
	}
};

const main = async () => {
	const requested = args.bump ?? '';
	if (!isBump(requested)) throw new Error('--bump must be patch, minor or major');
	const baseVersion = args['base-version'] ?? run('npm', ['view', PACKAGE, 'version']);
	const baseRef = releaseRef(baseVersion);
	const exceptions = await loadExceptions(baseVersion);

	/** @type {'patch' | 'minor' | 'major'} */
	let minimum = 'patch';
	/** @type {string[]} */ const major = [];
	/** @type {string[]} */ const minor = [];
	/** @type {string[]} */ const notes = [];
	/** @type {string[]} */ const accepted = [];

	if (!baseRef) {
		notes.push(
			`No tag or commit found for ${baseVersion}, so changed files, breaking commits and old tests were not checked.`
		);
	}

	// 1. Only docs or formatting changed? Then a patch is enough.
	let docsOnly = false;
	if (baseRef) {
		const changes = [];
		for (const line of git('diff', '--name-status', '--no-renames', baseRef, 'HEAD').split('\n')) {
			if (!line) continue;
			const [status, file] = line.split('\t');
			const kind = status === 'A' ? 'added' : status === 'D' ? 'deleted' : 'modified';
			const show = (/** @type {string} */ rev) => {
				try {
					return git('show', `${rev}:${file}`);
				} catch {
					return undefined;
				}
			};
			changes.push({
				path: file,
				status: /** @type {'added' | 'modified' | 'deleted'} */ (kind),
				before: kind === 'added' ? undefined : show(baseRef),
				after: kind === 'deleted' ? undefined : show('HEAD')
			});
		}
		const classified = await classifyChanges(changes);
		docsOnly = classified.docsOnly;
		notes.push(
			`${changes.length} files changed since ${baseVersion}: ${classified.docs.length} docs, ${classified.formatting.length} formatting only, ${classified.other.length} other.`
		);
	}

	if (docsOnly) {
		notes.push('Only documentation and formatting changed, so a patch is allowed.');
	} else {
		// 2. Public types.
		await rm(TMP, { recursive: true, force: true });
		await mkdir(TMP, { recursive: true });
		let oldDist = args['old-dist'];
		if (!oldDist) {
			const tarball = run('npm', [
				'pack',
				`${PACKAGE}@${baseVersion}`,
				'--pack-destination',
				TMP,
				'--silent'
			])
				.split('\n')
				.at(-1);
			run('tar', ['-xzf', path.join(TMP, tarball ?? ''), '-C', TMP]);
			oldDist = path.join(TMP, 'package/dist');
		}
		const newDist = path.join(TMP, 'new-dist');
		run('pnpm', ['exec', 'svelte-kit', 'sync']);
		run('pnpm', ['exec', 'svelte-package', '-o', newDist]);
		const api = await compareApis({
			oldEntry: path.join(oldDist, 'index.d.ts'),
			newEntry: path.join(newDist, 'index.d.ts'),
			workDir: path.join(TMP, 'api')
		});
		for (const name of api.removed) major.push(`\`${name}\` was removed.`);
		for (const change of api.incompatible) {
			const exception = exceptions.api.find(
				(/** @type {{ export: string, check: string }} */ e) =>
					e.export === change.name && e.check === change.check
			);
			const text = `\`${change.name}\` (${change.check}): ${change.message}`;
			if (exception) accepted.push(`${text} Accepted: ${exception.reason}`);
			else major.push(text);
		}
		for (const name of api.added) minor.push(`\`${name}\` was added.`);
		for (const name of api.imprecise) {
			notes.push(`\`${name}\` has type parameters that were compared loosely (as \`any\`).`);
		}

		if (baseRef) {
			// 3. Commits marked as breaking.
			const log = git('log', '--format=%H%x00%B%x1e', `${baseRef}..HEAD`);
			const commits = log
				.split('\x1e')
				.map((entry) => entry.trim())
				.filter(Boolean)
				.map((entry) => {
					const [sha, message] = entry.split('\x00');
					return { sha, message: message ?? '' };
				});
			for (const commit of breakingCommits(commits)) {
				const exception = exceptions.commits.find(
					(/** @type {{ sha: string }} */ e) =>
						typeof e.sha === 'string' && e.sha.length >= 7 && commit.sha.startsWith(e.sha)
				);
				const text = `Commit ${commit.sha.slice(0, 7)} is marked breaking: ${commit.note}`;
				if (exception) accepted.push(`${text} Accepted: ${exception.reason}`);
				else major.push(text);
			}

			// 4. The old release's tests against the new code.
			const tests = await runOldTests(baseRef);
			if ('skipped' in tests) {
				notes.push(`Old tests not run: ${tests.skipped}.`);
			} else {
				for (const name of tests.failed) {
					const exception = exceptions.tests.find(
						(/** @type {{ name: string }} */ e) => e.name === name
					);
					const text = `Test from ${baseVersion} now fails: ${name}`;
					if (exception) accepted.push(`${text} Accepted: ${exception.reason}`);
					else major.push(text);
				}
				notes.push(`Ran ${tests.ran} tests from ${baseVersion}; ${tests.failed.length} failed.`);
			}
		}
		await rm(TMP, { recursive: true, force: true });
	}

	if (major.length) minimum = 'major';
	else if (minor.length) minimum = maxBump(minimum, 'minor');

	const ok = allows(requested, minimum);
	const report = [
		`## Release check: ${baseVersion} → ${increment(baseVersion, requested)}`,
		'',
		`- Requested: **${requested}**`,
		`- Smallest allowed: **${minimum}**`,
		`- Result: ${ok ? '✅ allowed' : `❌ not allowed, use ${minimum} or larger`}`,
		''
	];
	const section = (/** @type {string} */ title, /** @type {string[]} */ items) => {
		if (items.length) report.push(`### ${title}`, '', ...items.map((i) => `- ${i}`), '');
	};
	section('Needs a major release', major);
	section('Needs a minor release', minor);
	section(`Accepted in ${EXCEPTIONS_FILE}`, accepted);
	section('Notes', notes);
	const markdown = report.join('\n');

	console.log(markdown);
	if (args.summary) await appendFile(args.summary, markdown + '\n');
	return ok ? 0 : 1;
};

main().then(
	(code) => process.exit(code),
	(error) => {
		console.error(`Release check failed to run: ${error instanceof Error ? error.message : error}`);
		process.exit(2);
	}
);
