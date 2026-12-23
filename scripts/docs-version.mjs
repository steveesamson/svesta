#!/usr/bin/env node
// Starts the docs for a new version: src/doc-versions/v<version>/, copied from the newest
// version, which stays as it is. Older docs are never edited; the site's version select
// lists every folder. Then `pnpm docs:sync` writes README.md into the new folder.
//
//   node scripts/docs-version.mjs 1.2.1                    # start the docs for 1.2.1
//   node scripts/docs-version.mjs 1.3.0 --released 1.2.0   # at release (prepare-release.yml)
//
// With --released, an unreleased folder started under another number is renamed instead.
import { cpSync, existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DOC_VERSIONS_DIR, planDocsVersion } from './lib/doc-versions.mjs';

const root = join(import.meta.dirname, '..', DOC_VERSIONS_DIR);

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: { released: { type: 'string' } }
});
const version = positionals[0]?.replace(/^v/, '');
if (!version) {
	console.error('Usage: node scripts/docs-version.mjs <x.y.z> [--released <x.y.z>]');
	process.exit(1);
}

const existing = existsSync(root)
	? readdirSync(root, { withFileTypes: true })
			.filter((entry) => entry.isDirectory() && /^v\d+\.\d+\.\d+$/.test(entry.name))
			.map((entry) => entry.name.slice(1))
	: [];

try {
	const plan = planDocsVersion(existing, version, values.released?.replace(/^v/, ''));
	const to = join(root, `v${version}`);
	if (plan.action === 'none') {
		console.log(`Docs for v${version} already exist.`);
	} else if (plan.action === 'rename') {
		renameSync(join(root, `v${plan.from}`), to);
		console.log(`Renamed the unreleased docs v${plan.from} to v${version}.`);
	} else {
		cpSync(join(root, `v${plan.from}`), to, { recursive: true });
		console.log(
			`Started the docs for v${version} from v${plan.from}. Edit README.md, then run: pnpm docs:sync`
		);
	}
} catch (error) {
	console.error(/** @type {Error} */ (error).message);
	process.exit(1);
}
