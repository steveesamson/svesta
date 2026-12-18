import type {
	Params,
	S3Options,
	S3PendingFile,
	S3RunOptions,
	TransportResponse,
	UploadedMedia,
	UploadFailure
} from '../types/index.js';
import { linkedController, runPool, withRetry } from './async.js';
import {
	aborted,
	isRetryableStatus,
	toUploadError,
	UploadBatchError,
	UploadError
} from './errors.js';
import {
	ROUTES,
	type CompleteResponse,
	type CompletedPart,
	type MultipartPresignResponse,
	type PresignResponse,
	type SignPartsResponse
} from './protocol.js';
import { putBlob } from './put-blob.js';

/** Sends a JSON POST to your server; the transport's `post`, relative to its BASE_URL. */
export type Post = (url: string, body: Params) => Promise<TransportResponse<unknown>>;

type Status = 'pending' | 'uploading' | 'uploaded' | 'failed';

type Item = {
	readonly blobUrl: string;
	readonly file: Blob | undefined;
	readonly fileName: string;
	readonly contentType: string;
	readonly size: number;
	status: Status;
	result?: UploadedMedia;
};

const toItem = (blobUrl: string, { file, fileName }: S3PendingFile): Item => ({
	blobUrl,
	file,
	fileName: fileName ?? (file instanceof File ? file.name : 'file'),
	contentType: (file?.type || 'application/octet-stream').toLowerCase(),
	size: file?.size ?? 0,
	status: 'pending'
});

/**
 * Uploads pending files to S3 through presigned URLs your server makes. Small files go up in one
 * PUT; large ones as a multipart upload, each part signed just before it goes, several at once,
 * with retries. A failed multipart upload is aborted. Files that went up are kept, so a retry after
 * a failure sends only the rest.
 */
export class S3Uploader {
	private readonly items = new Map<string, Item>();
	private readonly endpoint: string;
	private readonly fileConcurrency: number;
	private readonly partConcurrency: number;
	private readonly maxRetries: number;
	private readonly retryBaseDelayMs: number;

	constructor(
		private readonly post: Post,
		private readonly opts: S3Options
	) {
		this.endpoint = opts.endpoint.replace(/\/+$/, '');
		this.fileConcurrency = Math.max(1, opts.fileConcurrency ?? 3);
		this.partConcurrency = Math.max(1, opts.partConcurrency ?? 4);
		this.maxRetries = Math.max(0, opts.maxRetries ?? 3);
		this.retryBaseDelayMs = Math.max(0, opts.retryBaseDelayMs ?? 500);
	}

	/**
	 * Holds exactly these pending files: adds new ones, keeps how each one it already holds stands
	 * (an uploaded file stays uploaded), and lets go of the rest.
	 */
	load(pendings: Readonly<Record<string, S3PendingFile>>): this {
		for (const url of this.items.keys()) if (!(url in pendings)) this.items.delete(url);
		for (const [url, pending] of Object.entries(pendings)) {
			if (this.items.get(url)?.file !== pending.file) this.items.set(url, toItem(url, pending));
		}
		return this;
	}

	/**
	 * Uploads every held file not up yet; resolves with each file's upload by its `blob:` URL.
	 * Rejects with UploadBatchError if any failed, or an `ABORTED` UploadError when the signal fires.
	 */
	async upload(run: S3RunOptions = {}): Promise<Map<string, UploadedMedia>> {
		const targets = [...this.items.values()];
		const loaded = new Map(targets.map((t) => [t.blobUrl, t.status === 'uploaded' ? t.size : 0]));
		const totalBytes = targets.reduce((s, t) => s + t.size, 0);
		const emit = (): void => {
			if (!run.onProgress) return;
			const loadedBytes = [...loaded.values()].reduce((s, n) => s + n, 0);
			run.onProgress({
				loadedBytes,
				totalBytes,
				percent: totalBytes === 0 ? 100 : Math.min(100, (loadedBytes / totalBytes) * 100),
				completedFiles: targets.filter((t) => t.status === 'uploaded').length,
				totalFiles: targets.length
			});
		};
		emit();

		const failures: UploadFailure[] = [];
		await runPool(
			targets.filter((t) => t.status !== 'uploaded'),
			this.fileConcurrency,
			async (item) => {
				item.status = 'uploading';
				try {
					item.result = await this.uploadOne(item, run.signal, (n) => {
						loaded.set(item.blobUrl, n);
						emit();
					});
					item.status = 'uploaded';
					loaded.set(item.blobUrl, item.size);
				} catch (e) {
					item.status = 'failed';
					loaded.set(item.blobUrl, 0);
					failures.push({
						blobUrl: item.blobUrl,
						fileName: item.fileName,
						error: toUploadError(e)
					});
				}
				emit();
			},
			{ failFast: false }
		);

		if (run.signal?.aborted) throw aborted();
		if (failures.length > 0) throw new UploadBatchError(failures);

		const out = new Map<string, UploadedMedia>();
		for (const t of targets) if (t.result) out.set(t.blobUrl, t.result);
		return out;
	}

	/** Deletes uploaded files by URL. */
	async delete(urls: string[]): Promise<void> {
		if (urls.length) await this.api(ROUTES.delete, { urls });
	}

	private async uploadOne(
		item: Item,
		signal: AbortSignal | undefined,
		onLoaded: (bytes: number) => void
	): Promise<UploadedMedia> {
		const { file } = item;
		if (!file) throw new UploadError(`"${item.fileName}" has no file to upload`, 'VALIDATION');
		if (file.size === 0) throw new UploadError(`"${item.fileName}" is empty`, 'VALIDATION');
		const invalid = this.opts.validate?.(file, {
			fileName: item.fileName,
			contentType: item.contentType
		});
		if (invalid) throw new UploadError(invalid, 'VALIDATION');

		const presign = await this.api<PresignResponse>(
			ROUTES.presign,
			{ fileName: item.fileName, contentType: item.contentType, size: item.size },
			signal
		);
		const finish = (key: string, publicUrl: string | undefined): UploadedMedia => ({
			key,
			url: this.opts.resolveUrl?.(key, publicUrl) ?? publicUrl ?? key,
			size: item.size,
			contentType: item.contentType
		});

		if (presign.strategy === 'single') {
			await withRetry(
				() => {
					onLoaded(0);
					return putBlob(presign.url, file, presign.headers ?? {}, signal, onLoaded);
				},
				{ retries: this.maxRetries, baseDelayMs: this.retryBaseDelayMs, signal }
			);
			return finish(presign.key, presign.publicUrl);
		}
		if (presign.strategy === 'multipart') {
			return this.uploadMultipart(file, presign, signal, onLoaded, finish);
		}
		throw new UploadError('The server answered /presign with no strategy', 'INVALID_RESPONSE');
	}

	private async uploadMultipart(
		file: Blob,
		p: MultipartPresignResponse,
		signal: AbortSignal | undefined,
		onLoaded: (bytes: number) => void,
		finish: (key: string, publicUrl: string | undefined) => UploadedMedia
	): Promise<UploadedMedia> {
		const { key, uploadId, partSize, partCount } = p;
		const fileAbort = linkedController(signal);
		const partLoaded = new Array<number>(partCount).fill(0);
		const completed: CompletedPart[] = [];
		const report = (): void => onLoaded(partLoaded.reduce((s, n) => s + n, 0));

		try {
			const partNumbers = Array.from({ length: partCount }, (_, i) => i + 1);
			const errors = await runPool(
				partNumbers,
				this.partConcurrency,
				async (partNumber) => {
					const start = (partNumber - 1) * partSize;
					const blob = file.slice(start, Math.min(start + partSize, file.size));
					const etag = await withRetry(
						async () => {
							partLoaded[partNumber - 1] = 0;
							report();
							// Signed right before use: no URL expires mid-upload, and a retry gets a fresh one.
							const signed = await this.api<SignPartsResponse>(
								ROUTES.signParts,
								{ key, uploadId, partNumbers: [partNumber] },
								fileAbort.signal,
								0
							);
							const url = signed.urls?.find((u) => u.partNumber === partNumber)?.url;
							if (!url) {
								throw new UploadError('The server did not sign the part', 'INVALID_RESPONSE');
							}
							const res = await putBlob(url, blob, {}, fileAbort.signal, (n) => {
								partLoaded[partNumber - 1] = n;
								report();
							});
							if (!res.etag) {
								throw new UploadError(
									'S3 did not expose the ETag header. Add "ETag" to ExposeHeaders in the bucket CORS config.',
									'MISSING_ETAG'
								);
							}
							return res.etag;
						},
						{
							retries: this.maxRetries,
							baseDelayMs: this.retryBaseDelayMs,
							signal: fileAbort.signal
						}
					);
					partLoaded[partNumber - 1] = blob.size;
					report();
					completed.push({ partNumber, etag });
				},
				{ failFast: true, onError: () => fileAbort.abort() }
			);

			if (errors.length > 0) {
				if (signal?.aborted) throw aborted();
				// The root cause, not the ABORTED errors stopping the other parts caused.
				const all = errors.map(toUploadError);
				throw all.find((e) => e.code !== 'ABORTED') ?? all[0];
			}

			completed.sort((a, b) => a.partNumber - b.partNumber);
			const done = await this.api<CompleteResponse>(
				ROUTES.complete,
				{ key, uploadId, parts: completed },
				signal
			);
			return finish(done.key ?? key, done.publicUrl ?? p.publicUrl);
		} catch (e) {
			// Best effort: free the parts. No signal: the caller's may have fired already.
			await this.api(ROUTES.abort, { key, uploadId }, undefined, 0).catch(() => undefined);
			throw e;
		}
	}

	/**
	 * POSTs to one of the routes, through the transport (its fetch, headers and beforeSend). The
	 * answer is only read here, to drive the upload: it never goes into a store.
	 */
	private api<K>(
		route: string,
		body: Params,
		signal?: AbortSignal,
		retries = this.maxRetries
	): Promise<K> {
		return withRetry(
			async () => {
				if (signal?.aborted) throw aborted();
				const { error, status, ...rest } = await this.post(`${this.endpoint}${route}`, body);
				if (signal?.aborted) throw aborted();
				if (error) {
					throw new UploadError(error, 'SERVER', { status, retryable: isRetryableStatus(status) });
				}
				return rest as K;
			},
			{ retries, baseDelayMs: this.retryBaseDelayMs, signal }
		);
	}
}
