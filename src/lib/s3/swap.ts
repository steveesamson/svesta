/** Whether `value` is a `blob:` URL: a file still on the device, shown by its preview URL. */
export const isBlobUrl = (value: unknown): value is string =>
	typeof value === 'string' && value.startsWith('blob:');

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
	if (typeof value !== 'object' || value === null) return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
};

const replaceIn = (text: string, urlMap: ReadonlyMap<string, string>): string => {
	let out = text;
	for (const [blob, url] of urlMap) out = out.split(blob).join(url);
	return out;
};

/**
 * A copy of `value` with every `blob:` URL in `urlMap` replaced by its uploaded URL, inside
 * strings too (an editor's HTML and its JSON delta hold them amid other text). Plain objects and
 * arrays are walked; anything else (a File, a Date) is kept as it is.
 *
 * The items of a top-level `media` list (microform's media list) whose URL was swapped become
 * uploaded items: `type: 'url'`, `uploaded: true`, without their `file`. Saved that way, a later
 * edit of the form knows they are yours to delete once removed.
 */
export const swapBlobUrls = <T>(value: T, urlMap: ReadonlyMap<string, string>): T => {
	if (urlMap.size === 0) return value;
	const swap = (v: unknown): unknown => {
		if (typeof v === 'string') return v.includes('blob:') ? replaceIn(v, urlMap) : v;
		if (Array.isArray(v)) return v.map(swap);
		if (isPlainObject(v))
			return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)]));
		return v;
	};
	const out = swap(value);
	if (isPlainObject(out) && isPlainObject(value) && Array.isArray(value.media)) {
		out.media = value.media.map((item, i) => {
			const swapped = (out.media as unknown[])[i];
			if (!isPlainObject(item) || !isPlainObject(swapped)) return swapped;
			if (typeof item.url !== 'string' || !urlMap.has(item.url)) return swapped;
			// eslint-disable-next-line @typescript-eslint/no-unused-vars
			const { file, ...rest } = swapped;
			return { ...rest, type: 'url', uploaded: true };
		});
	}
	return out as T;
};
