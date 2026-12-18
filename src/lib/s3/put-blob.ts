import { aborted, isRetryableStatus, UploadError } from './errors.js';

/** PUTs a blob to a presigned URL, with upload progress (fetch can't report it; XHR can). */
export const putBlob = (
	url: string,
	body: Blob,
	headers: Record<string, string>,
	signal: AbortSignal | undefined,
	onProgress: (loaded: number) => void
): Promise<{ etag: string | null }> =>
	new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(aborted());
			return;
		}
		const xhr = new XMLHttpRequest();
		const onAbort = (): void => xhr.abort();
		const cleanup = (): void => signal?.removeEventListener('abort', onAbort);

		xhr.open('PUT', url);
		for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);

		xhr.upload.onprogress = (e): void => {
			if (e.lengthComputable) onProgress(e.loaded);
		};
		xhr.onload = (): void => {
			cleanup();
			if (xhr.status >= 200 && xhr.status < 300) {
				onProgress(body.size);
				resolve({ etag: xhr.getResponseHeader('ETag') });
				return;
			}
			const s3Code = /<Code>([^<]+)<\/Code>/.exec(xhr.responseText ?? '')?.[1];
			reject(
				new UploadError(
					`Storage rejected the upload (HTTP ${xhr.status}${s3Code ? `, ${s3Code}` : ''})`,
					'HTTP',
					{ status: xhr.status, retryable: isRetryableStatus(xhr.status) }
				)
			);
		};
		xhr.onerror = (): void => {
			cleanup();
			reject(new UploadError('Network error while uploading', 'NETWORK', { retryable: true }));
		};
		xhr.ontimeout = xhr.onerror;
		xhr.onabort = (): void => {
			cleanup();
			reject(aborted());
		};

		signal?.addEventListener('abort', onAbort, { once: true });
		xhr.send(body);
	});
