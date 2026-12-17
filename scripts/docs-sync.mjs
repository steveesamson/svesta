// Writes the docs page from README.md, formatted with the repo's Prettier config.
//   node scripts/docs-sync.mjs          write src/routes/+page.md
//   node scripts/docs-sync.mjs --check  exit 1 if it is out of date
import { readFile, writeFile } from 'node:fs/promises';
import * as prettier from 'prettier';
import { DOCS_PAGE_PATH, README_PATH, toDocsPage } from './lib/docs-page.mjs';

const check = process.argv.includes('--check');

const readme = await readFile(README_PATH, 'utf8');
const options = (await prettier.resolveConfig(DOCS_PAGE_PATH)) ?? {};
const page = await prettier.format(toDocsPage(readme), { ...options, filepath: DOCS_PAGE_PATH });
const current = await readFile(DOCS_PAGE_PATH, 'utf8').catch(() => '');

if (check) {
	if (current !== page) {
		console.error(`${DOCS_PAGE_PATH} is out of date with ${README_PATH}. Run: pnpm docs:sync`);
		process.exit(1);
	}
	console.log(`${DOCS_PAGE_PATH} matches ${README_PATH}.`);
} else if (current !== page) {
	await writeFile(DOCS_PAGE_PATH, page);
	console.log(`Wrote ${DOCS_PAGE_PATH} from ${README_PATH}.`);
} else {
	console.log(`${DOCS_PAGE_PATH} is already up to date.`);
}
