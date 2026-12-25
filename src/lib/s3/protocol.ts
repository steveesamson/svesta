/**
 * The routes svesta's S3 uploads call on your server, under the `s3` endpoint, and what they take
 * and answer. Every route is a POST with a JSON body. Your server signs; files go straight from the
 * browser to the bucket.
 */

export const ROUTES = {
	/** Starts an upload: one presigned PUT for a small file, a multipart upload for a large one. */
	presign: '/multipart/presign',
	/** Presigns the PUT of one or more parts of a multipart upload. */
	signParts: '/multipart/signparts',
	/** Completes a multipart upload from its parts' ETags. */
	complete: '/multipart/complete',
	/** Aborts a multipart upload, freeing its parts. */
	abort: '/multipart/abort',
	/** Deletes uploaded files, by URL: the form's `files.removed`, once the save went through. */
	delete: '/multipart/delete'
} as const;

export interface PresignRequest {
	fileName: string;
	contentType: string;
	size: number;
}
export interface SinglePresignResponse {
	strategy: 'single';
	key: string;
	url: string;
	method: 'PUT';
	headers?: Record<string, string>;
	expiresIn?: number;
	publicUrl?: string;
}
export interface MultipartPresignResponse {
	strategy: 'multipart';
	key: string;
	uploadId: string;
	partSize: number;
	partCount: number;
	publicUrl?: string;
}
export type PresignResponse = SinglePresignResponse | MultipartPresignResponse;

export interface SignPartsRequest {
	key: string;
	uploadId: string;
	partNumbers: number[];
}
export interface SignPartsResponse {
	urls: Array<{ partNumber: number; url: string }>;
	expiresIn?: number;
}
export interface CompletedPart {
	partNumber: number;
	etag: string;
}
export interface CompleteRequest {
	key: string;
	uploadId: string;
	parts: CompletedPart[];
}
export interface CompleteResponse {
	key: string;
	size?: number;
	publicUrl?: string;
}
export interface AbortRequest {
	key: string;
	uploadId: string;
}
export interface DeleteRequest {
	urls: string[];
}
