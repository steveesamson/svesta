/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Fetch, InternalTransportType } from './internal.js';

export type HTTPMethod =
	| 'GET'
	| 'POST'
	| 'DELETE'
	| 'PUT'
	| 'HEAD'
	| 'OPTIONS'
	| 'PATCH'
	| 'UPLOAD'
	| 'get'
	| 'post'
	| 'delete'
	| 'put'
	| 'head'
	| 'options'
	| 'patch'
	| 'upload';

export type WithID = { id?: any } & Params;
export type Order = 'asc' | 'desc' | string;

export type Params<T = any> = {
	[key: string]: T;
};

type ContentType = 'ApplicationJson' | 'FormURLEncoded';
export type ContentTypes = {
	[key in ContentType]: string;
};
export type UseEvent<T> = {
	is: (value: T) => boolean;
	get value(): T;
	set value(data: T);
	clear: () => void;
	get error(): string;
	set error(err: string);
};
export type UseEventProps<T> = {
	type: string;
	data?: T;
	error?: string;
};
export type EventHandler = (data?: Params) => void;

export type TransportResponse<T = unknown> = {
	error?: string;
	data?: T;
	status: number;
	message?: string;
};

export type StoreResult<T extends WithID> = {
	data?: T[];
	recordCount: number;
	pages: number;
	page: number;
	limit?: number;
	loading?: boolean;
	error?: string | null | undefined;
};
export type StoreState<T extends WithID> = {
	data?: T[];
	recordCount: number;
	pages: number;
	page: number;
	limit?: number;
	loading?: boolean;
	error?: string | null | undefined;
	params?: Params;
};
export type StoreEvent = 'refresh' | 'create' | 'destroy' | 'update';
export type StoreResultTransformer<T extends WithID> = (response: any) => StoreResult<T>;
export type StoreQueryTransformer = (response: any) => Params;

export interface Store<T extends WithID> {
	result: StoreResult<T>;
	sync: (init?: StoreState<T>) => Promise<void>;
	more: () => Promise<void>;
	pageTo: (page: number) => Promise<void>;
	next: () => Promise<void>;
	prev: () => Promise<void>;
	on: (event: StoreEvent, handler: EventHandler) => () => void;
	search: (searchTerm: string) => void;
	destroy: (where: T) => Promise<TransportResponse<T>>;
	save: (delta: T) => Promise<TransportResponse<T>>;
	find: (value: any, key: string) => Promise<T | undefined>;
	post: <K = Params>(path: string, params: Params) => Promise<TransportResponse<K>>;
	get: <K = Params>(path: string, params: Params) => Promise<TransportResponse<K>>;
	despace: (data: Params) => Promise<TransportResponse>;
	upload: (file: Params) => Promise<TransportResponse>;
	/**
	 * Uploads a form's files to S3 (or any S3-compatible store) through the store's `s3` endpoint,
	 * and resolves with `data`, each `blob:` URL replaced by its uploaded URL. Chain `.save(…)` to
	 * save the result through the store, and `.cleanup()` to then delete `files.removed` and free
	 * the previews. Nothing runs until the chain is awaited.
	 */
	s3: <D>(files: S3Files | undefined, data: D, run?: S3RunOptions) => S3Upload<T, D>;
	// paginate: (offset: number) => Promise<void>;
	filter: (query: Partial<T>) => void;
	remove: (inData: T) => void;
	add: (inData: T) => void;
	patch: (inData: T) => void;
	debug: () => void;
}
export type IOSocketTransport = 'websocket' | 'polling';
export type SocketIOConfig = {
	transports: IOSocketTransport[];
	REALTIME_BASE_URL?: string;
	auth?: (cb: (args: Params) => void) => void;
};
export type TransportConfig = {
	BASE_URL: string;
	fetch?: Fetch;
	DEBUG?: boolean;
	context?: string;
	realTime?: SocketIOConfig;
	init?: RequestInit;
	beforeSend?: (headers: Params) => void;
	/** S3 uploads for every store on this transport: the route path, or the options. */
	s3?: string | S3Options;
};

export type TransportType = {
	status: NetworkStatus;
	upload: <T = Params>(url: string, body: Params) => Promise<TransportResponse<T>>;
	get: <T = Params>(url: string, params?: Params) => Promise<TransportResponse<T>>;
	delete: <T = Params>(url: string, params?: Params) => Promise<TransportResponse<T>>;
	post: <T = Params>(url: string, body: Params) => Promise<TransportResponse<T>>;
	put: <T = Params>(url: string, body: Params) => Promise<TransportResponse<T>>;
	patch: <T = Params>(url: string, body: Params) => Promise<TransportResponse<T>>;
	options: (url: string, body: Params) => Promise<TransportResponse>;
};
export type TransportInstanceProps = {
	fetch: Fetch;
	context?: string;
	beforeSend?: (headers: Params) => void;
};
export type TransportFactory = {
	configure: (config: TransportConfig) => InternalTransportType;
	instance: (context?: string | TransportInstanceProps) => InternalTransportType;
};

export type StoreProps<T extends WithID> = {
	params?: Params;
	orderAndBy?: Order;
	namespace?: string;
	initData?: StoreState<T>;
	transportContext?: string;
	includes?: string;
	resultTransformer?: StoreResultTransformer<T>;
	queryTransformer?: StoreQueryTransformer;
	/** S3 uploads for this store: the route path, or the options. Overrides the transport's. */
	s3?: string | S3Options;
};

export type NetworkStatus = {
	online: boolean;
};

export type Network = {
	status: NetworkStatus;
	qeueuRefresh: () => void;
};

/* ── S3 uploads ── */

/** Where and how a store uploads to S3. Your server provides the routes (see the docs). */
export type S3Options = {
	/** Where the upload routes are mounted, under the transport's `BASE_URL`, e.g. `/uploads`. */
	endpoint: string;
	/** Files uploaded at once. Default 3. */
	fileConcurrency?: number;
	/** Parts of one large file uploaded at once. Default 4. */
	partConcurrency?: number;
	/** Retries per request or part, for network errors, 5xx, 408 and 429. Default 3. */
	maxRetries?: number;
	/** The first retry waits about this long, in ms; each next one twice as long. Default 500. */
	retryBaseDelayMs?: number;
	/** Rejects a file before anything is sent: return the reason. Your server still decides. */
	validate?: (file: Blob, meta: { fileName: string; contentType: string }) => string | null | void;
	/** The URL to put in place of a file's `blob:` URL. Default: the server's `publicUrl`, else the key. */
	resolveUrl?: (key: string, publicUrl: string | undefined) => string;
};

/** A file waiting to upload: microform's media item (a value of `files.pendings`) fits. */
export type S3PendingFile = {
	file?: Blob;
	fileName?: string;
};

/** A form's files: microform's `files` (from the submit handler's `{ data, files }`) fits. */
export type S3Files = {
	/** Files to upload, by their `blob:` URL. */
	readonly pendings: Readonly<Record<string, S3PendingFile>>;
	/** Uploaded URLs taken out of the form, deleted by `cleanup()`. */
	readonly removed?: Iterable<string>;
	/** Frees the `blob:` previews and forgets the files; called by `cleanup()`. */
	clear?: () => void;
};

export type S3RunOptions = {
	signal?: AbortSignal;
	onProgress?: (progress: UploadProgress) => void;
};

export type UploadProgress = {
	loadedBytes: number;
	totalBytes: number;
	/** 0 to 100. */
	percent: number;
	completedFiles: number;
	totalFiles: number;
};

export type UploadedMedia = {
	key: string;
	/** What replaces the `blob:` URL. */
	url: string;
	size: number;
	contentType: string;
};

export type UploadErrorCode =
	| 'ABORTED'
	| 'NETWORK'
	| 'HTTP'
	| 'SERVER'
	| 'VALIDATION'
	| 'MISSING_ETAG'
	| 'INVALID_RESPONSE'
	| 'UNKNOWN';

export type UploadFailure = {
	/** The file's `blob:` URL. */
	blobUrl: string;
	fileName: string;
	error: Error & { code: UploadErrorCode; status?: number };
};

/** What an S3 chain resolves with: a TransportResponse, with the failed files, if any. */
export type S3Response<R> = TransportResponse<R> & {
	/** The files that failed to upload. The rest are kept: running the chain again skips them. */
	failures?: UploadFailure[];
	/** Set when the save went through but deleting `files.removed` did not. */
	cleanupError?: string;
};

/** `store.s3(files, data)`: awaited, uploads and resolves with the swapped data. */
export interface S3Upload<T extends WithID, D> extends PromiseLike<S3Response<D>> {
	/** Then saves through the store: the swapped data as is, or what `map` makes of it. */
	save: (map?: (data: D) => T) => S3Save<T>;
}
/** `.save(…)`: awaited, uploads, then saves, and resolves with the save's response. */
export interface S3Save<T extends WithID> extends PromiseLike<S3Response<T>> {
	/** Once saved: deletes `files.removed` and calls `files.clear()`. */
	cleanup: () => PromiseLike<S3Response<T>>;
}
