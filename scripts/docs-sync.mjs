// Writes the newest docs version's page from README.md, formatted with the repo's Prettier config.
//   node scripts/docs-sync.mjs          write src/doc-versions/v<newest>/docs.md
//   node scripts/docs-sync.mjs --check  exit 1 if it is out of date
//
// A released version's page is never changed. Once a version is released (it is
// package.json's version), README changes go into the next version's docs: start them
// with `node scripts/docs-version.mjs <x.y.z>`, then run this again.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import * as prettier from 'prettier';
import { DOC_VERSIONS_DIR, docsPagePath, syncTarget } from './lib/doc-versions.mjs';
import { README_PATH, toDocsPage } from './lib/docs-page.mjs';

const check = process.argv.includes('--check');

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const existing = (await readdir(DOC_VERSIONS_DIR, { withFileTypes: true }))
	.filter((entry) => entry.isDirectory() && /^v\d+\.\d+\.\d+$/.test(entry.name))
	.map((entry) => entry.name.slice(1));
const { version, draft } = syncTarget(existing, pkg.version);
const path = docsPagePath(version);

const readme = await readFile(README_PATH, 'utf8');
const options = (await prettier.resolveConfig(path)) ?? {};
const page = await prettier.format(toDocsPage(readme), { ...options, filepath: path });
const current = await readFile(path, 'utf8').catch(() => '');

const released = () => {
	console.error(
		`${README_PATH} changed since v${version} was released, and its docs (${path}) are never edited.\n` +
			`Start the docs for the next version, then sync them:\n` +
			`  node scripts/docs-version.mjs <x.y.z>\n  pnpm docs:sync`
	);
	process.exit(1);
};

if (current === page) {
	console.log(`${path} matches ${README_PATH}.`);
} else if (!draft) {
	released();
} else if (check) {
	console.error(`${path} is out of date with ${README_PATH}. Run: pnpm docs:sync`);
	process.exit(1);
} else {
	await writeFile(path, page);
	console.log(`Wrote ${path} from ${README_PATH}.`);
}
