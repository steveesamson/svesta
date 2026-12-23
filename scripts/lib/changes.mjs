// Classifies what changed since the last release: docs, formatting, breaking markers.
import * as prettier from 'prettier';

// Files that are documentation or the docs/demo site, never the published package.
const DOC_PATTERNS = [/\.md$/i, /^docs\//, /^src\/routes\//, /^src\/doc-versions\//, /^static\//];

/** @param {string} path */
export const isDocFile = (path) => DOC_PATTERNS.some((pattern) => pattern.test(path));

/**
 * Whether two versions of a file differ only in formatting, judged by
 * formatting both with the repo's Prettier config. Files Prettier cannot
 * parse count as real changes.
 * @param {string} path
 * @param {string} before
 * @param {string} after
 */
export const isFormattingOnly = async (path, before, after) => {
	try {
		const options = (await prettier.resolveConfig(path)) ?? {};
		const format = (/** @type {string} */ text) =>
			prettier.format(text, { ...options, filepath: path });
		return (await format(before)) === (await format(after));
	} catch {
		return false;
	}
};

/**
 * @typedef {{ path: string, status: 'added' | 'modified' | 'deleted', before?: string, after?: string }} FileChange
 */

/**
 * Splits changes into docs, formatting-only and the rest.
 * @param {FileChange[]} changes
 */
export const classifyChanges = async (changes) => {
	/** @type {string[]} */ const docs = [];
	/** @type {string[]} */ const formatting = [];
	/** @type {string[]} */ const other = [];
	for (const change of changes) {
		if (isDocFile(change.path)) {
			docs.push(change.path);
		} else if (
			change.status === 'modified' &&
			change.before !== undefined &&
			change.after !== undefined &&
			(await isFormattingOnly(change.path, change.before, change.after))
		) {
			formatting.push(change.path);
		} else {
			other.push(change.path);
		}
	}
	return { docs, formatting, other, docsOnly: other.length === 0 };
};

// "BREAKING:" or "BREAKING CHANGE:" at the start of a line, or a
// conventional-commit "!" before the colon (e.g. "feat!: ..." or "fix(api)!: ...").
const BREAKING_LINE = /^BREAKING(?: CHANGE)?:\s*(.+)$/m;
const BREAKING_SUBJECT = /^[a-z]+(?:\([^)]*\))?!:\s*(.+)$/;

/**
 * Commits whose message marks them as breaking.
 * @param {{ sha: string, message: string }[]} commits
 */
export const breakingCommits = (commits) =>
	commits.flatMap(({ sha, message }) => {
		const subject = message.split('\n', 1)[0];
		const line = BREAKING_LINE.exec(message);
		const conventional = BREAKING_SUBJECT.exec(subject);
		if (!line && !conventional) return [];
		return [{ sha, subject, note: line ? line[1].trim() : subject }];
	});
