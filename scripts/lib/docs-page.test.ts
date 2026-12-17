// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { toDocsPage } from './docs-page.mjs';

describe('toDocsPage', () => {
	it('adds the page head and a do-not-edit notice', () => {
		const page = toDocsPage('# svesta\n');

		expect(page.startsWith('<svelte:head>')).toBe(true);
		expect(page).toContain('Edit README.md instead');
		expect(page.endsWith('# svesta\n')).toBe(true);
	});

	it('drops the Docs and Demo links that point at the site itself', () => {
		const readme =
			'# svesta\n\nIntro.\n\n[Docs](https://steveesamson.github.io/svesta)\n[Demo](https://steveesamson.github.io/svesta/demo)\n\n## Installation\n';

		const page = toDocsPage(readme);

		expect(page).not.toContain('[Docs]');
		expect(page).not.toContain('[Demo]');
		expect(page).toContain('Intro.\n\n## Installation');
	});

	it('turns in-page links into plain text, keeping other links', () => {
		const readme =
			'See [Per-request `instance()`](#per-request) and [npm](https://www.npmjs.com/package/svesta).\n';

		const page = toDocsPage(readme);

		expect(page).toContain(
			'See Per-request `instance()` and [npm](https://www.npmjs.com/package/svesta).'
		);
	});
});
