import { aborted, toUploadError } from './errors.js';

/** Runs `fn`, trying again on retryable errors with exponential backoff and jitter. */
export const withRetry = async <T>(
	fn: (attempt: number) => Promise<T>,
	o: { retries: number; baseDelayMs: number; signal?: AbortSignal }
): Promise<T> => {
	for (let attempt = 0; ; attempt++) {
		try {
			return await fn(attempt);
		} catch (e) {
			const err = toUploadError(e);
			if (!err.retryable || attempt >= o.retries || o.signal?.aborted) throw err;
			await sleep(o.baseDelayMs * 2 ** attempt * (0.5 + Math.random()), o.signal);
		}
	}
};

export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
	new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(aborted());
			return;
		}
		const onAbort = (): void => {
			clearTimeout(t);
			reject(aborted());
		};
		const t = setTimeout(() => {
			signal?.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
		signal?.addEventListener('abort', onAbort, { once: true });
	});

/** An AbortController that also aborts when `parent` does. */
export const linkedController = (parent: AbortSignal | undefined): AbortController => {
	const c = new AbortController();
	if (parent) {
		if (parent.aborted) c.abort();
		else parent.addEventListener('abort', () => c.abort(), { once: true });
	}
	return c;
};

/**
 * Runs `worker` over `items`, at most `limit` at once. Never rejects: returns the errors. With
 * failFast, no new item starts after the first error.
 */
export const runPool = async <T>(
	items: readonly T[],
	limit: number,
	worker: (item: T) => Promise<void>,
	opts: { failFast: boolean; onError?: () => void }
): Promise<unknown[]> => {
	const errors: unknown[] = [];
	let next = 0;
	let stopped = false;

	const lane = async (): Promise<void> => {
		while (!stopped && next < items.length) {
			const item = items[next++] as T;
			try {
				await worker(item);
			} catch (e) {
				errors.push(e);
				if (opts.failFast && !stopped) {
					stopped = true;
					opts.onError?.();
				}
			}
		}
	};

	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
	return errors;
};
