// Just enough semver for releases: x.y.z versions and patch < minor < major bumps.

/** @typedef {'patch' | 'minor' | 'major'} Bump */

/** @type {Bump[]} */
export const BUMPS = ['patch', 'minor', 'major'];

/**
 * @param {string} value
 * @returns {value is Bump}
 */
export const isBump = (value) => /** @type {string[]} */ (BUMPS).includes(value);

/**
 * The larger of two bumps.
 * @param {Bump} a
 * @param {Bump} b
 * @returns {Bump}
 */
export const maxBump = (a, b) => (BUMPS.indexOf(a) >= BUMPS.indexOf(b) ? a : b);

/**
 * Whether `requested` is at least `minimum`.
 * @param {Bump} requested
 * @param {Bump} minimum
 */
export const allows = (requested, minimum) => BUMPS.indexOf(requested) >= BUMPS.indexOf(minimum);

/**
 * @param {string} version
 * @returns {[number, number, number]}
 */
export const parse = (version) => {
	const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
	if (!match) throw new Error(`Not a plain x.y.z version: ${version}`);
	return [Number(match[1]), Number(match[2]), Number(match[3])];
};

/**
 * The version after a bump.
 * @param {string} version
 * @param {Bump} bump
 */
export const increment = (version, bump) => {
	const [major, minor, patch] = parse(version);
	if (bump === 'major') return `${major + 1}.0.0`;
	if (bump === 'minor') return `${major}.${minor + 1}.0`;
	return `${major}.${minor}.${patch + 1}`;
};

/**
 * The bump that turns `from` into `to`, or null if `to` is not one bump ahead.
 * @param {string} from
 * @param {string} to
 * @returns {Bump | null}
 */
export const bumpBetween = (from, to) => {
	for (const bump of BUMPS) {
		if (increment(from, bump) === to) return bump;
	}
	return null;
};
