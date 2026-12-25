import type {
	S3Files,
	S3Response,
	S3RunOptions,
	S3Save,
	S3Upload,
	TransportResponse,
	WithID
} from '../types/index.js';
import { toUploadError, UploadBatchError } from './errors.js';
import { swapBlobUrls } from './swap.js';
import type { S3Uploader } from './uploader.js';

type Deps<T extends WithID> = {
	/** The store's uploader, or why there is none. */
	uploader: () => S3Uploader | string;
	/** The store's save. */
	save: (record: T) => Promise<TransportResponse<T>>;
};

const failed = (e: unknown): S3Response<never> => {
	if (e instanceof UploadBatchError) {
		const failures = [...e.failures];
		return { error: e.message, status: failures[0]?.error.status ?? 500, failures };
	}
	const error = toUploadError(e);
	if (error.code === 'ABORTED') return { error: error.message, status: 499 };
	return { error: error.message, status: error.status ?? 500 };
};

/**
 * `store.s3(files, data)`, then optionally `.save(map?)` and `.cleanup()`. The steps only record
 * what to do; the run starts once the chain is awaited (or `.then` is called), and runs once.
 *
 * Call paths, and which of them reach the store:
 * - upload: the uploader's route calls (`transport.post`) and bucket PUTs (XMLHttpRequest). Never
 *   the store. A failure ends the run here, before any save.
 * - save: `deps.save`, the store's own save. The only step that can change the store, and only
 *   for a reply with `data` and no `error`.
 * - cleanup: the uploader's `/multipart/delete` call (`transport.post`) and `files.clear()`. Never the
 *   store; it runs only after a save without `error`.
 */
export const s3Chain = <T extends WithID, D>(
	deps: Deps<T>,
	files: S3Files | undefined,
	data: D,
	run: S3RunOptions = {}
): S3Upload<T, D> => {
	let saving = false;
	let map: ((data: D) => T) | undefined;
	let cleanup = false;
	let running: Promise<S3Response<unknown>> | undefined;

	const execute = async (): Promise<S3Response<unknown>> => {
		if (typeof window === 'undefined') {
			return { error: 'S3 uploads run in the browser only', status: 500 };
		}
		const uploader = deps.uploader();
		if (typeof uploader === 'string') return { error: uploader, status: 500 };

		let swapped: D;
		try {
			uploader.load(files?.pendings ?? {});
			const uploads = await uploader.upload(run);
			swapped = swapBlobUrls(data, new Map([...uploads].map(([blob, u]) => [blob, u.url])));
		} catch (e) {
			return failed(e);
		}
		// Not saving: the swapped data is only returned, never put in the store.
		if (!saving) return { data: swapped, status: 200 };

		// The store's save: it updates the store only for a reply with `data` and no `error`.
		const saved = await deps.save(map ? map(swapped) : (swapped as unknown as T));
		if (saved.error || !cleanup) return saved;

		let cleanupError: string | undefined;
		try {
			await uploader.delete([...(files?.removed ?? [])]);
		} catch (e) {
			cleanupError = toUploadError(e).message;
		}
		// Saved: the files are where they belong now, so forget them and free the previews.
		uploader.load({});
		files?.clear?.();
		return cleanupError ? { ...saved, cleanupError } : saved;
	};

	const start = () => (running ??= execute());
	const notStarted = (step: string) => {
		if (running) throw new Error(`store.s3: chain .${step}() before awaiting the chain`);
	};
	const then = <R>() =>
		((onfulfilled, onrejected) => start().then(onfulfilled as never, onrejected)) as PromiseLike<
			S3Response<R>
		>['then'];

	const saveStage: S3Save<T> = {
		then: then<T>(),
		cleanup() {
			notStarted('cleanup');
			cleanup = true;
			return { then: then<T>() };
		}
	};
	return {
		then: then<D>(),
		save(mapper?: (data: D) => T) {
			notStarted('save');
			saving = true;
			map = mapper;
			return saveStage;
		}
	};
};
