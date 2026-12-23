import { error } from '@sveltejs/kit';
import { isVersion, latest, loadDocs, versions } from '../../doc-versions/index.js';
import type { EntryGenerator, PageLoad } from './$types.js';

// `/` shows the newest docs; `/v1.2.0` and so on show older (and the newest) releases.
export const entries: EntryGenerator = () => versions.map((version) => ({ version }));

export const load: PageLoad = async ({ params }) => {
	const version = params.version ?? latest;
	if (!isVersion(version)) error(404, `No docs for ${version}`);
	return { version, Docs: await loadDocs(version) };
};
