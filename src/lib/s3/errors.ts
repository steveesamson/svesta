import type { UploadErrorCode, UploadFailure } from '../types/index.js';

/** Why an upload request or file failed. */
export class UploadError extends Error {
	readonly code: UploadErrorCode;
	readonly status: number | undefined;
	/** Whether trying again may work: network errors, 5xx, 408 and 429. */
	readonly retryable: boolean;

	constructor(
		message: string,
		code: UploadErrorCode,
		opts: { status?: number; retryable?: boolean; cause?: unknown } = {}
	) {
		super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
		this.name = 'UploadError';
		this.code = code;
		this.status = opts.status;
		this.retryable = opts.retryable ?? false;
	}
}

/** One or more files of a batch failed. The files that went up are kept, so a retry skips them. */
export class UploadBatchError extends Error {
	constructor(readonly failures: readonly UploadFailure[]) {
		super(
			`${failures.length} upload(s) failed: ` +
				failures.map((f) => `${f.fileName} (${f.error.message})`).join('; ')
		);
		this.name = 'UploadBatchError';
	}
}

export const aborted = () => new UploadError('Upload aborted', 'ABORTED');

export const isRetryableStatus = (status: number) =>
	status >= 500 || status === 408 || status === 429;

export const toUploadError = (e: unknown): UploadError => {
	if (e instanceof UploadError) return e;
	if (e instanceof DOMException && e.name === 'AbortError') {
		return new UploadError('Upload aborted', 'ABORTED', { cause: e });
	}
	if (e instanceof TypeError) {
		return new UploadError('Network error', 'NETWORK', { retryable: true, cause: e });
	}
	return new UploadError(e instanceof Error ? e.message : 'Unknown upload error', 'UNKNOWN', {
		cause: e
	});
};
