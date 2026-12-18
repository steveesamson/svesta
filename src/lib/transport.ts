/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEvents } from './events.svelte.js';
import { network } from './network.svelte.js';
import { useRealtime } from './realtime.js';
import type {
	HTTPMethod,
	Params,
	TransportResponse,
	TransportConfig,
	TransportFactory,
	UseEvent,
	TransportInstanceProps,
	ContentTypes
} from './types/index.js';
import type { Comet, StoreListener, InternalTransportType } from './types/internal.js';
import { toQueryString } from './utils.js';

export const contentType: ContentTypes = {
	ApplicationJson: 'application/json',
	FormURLEncoded: 'application/x-www-form-urlencoded'
};
const transportsMap: Params<TransportImpl> = {};
export const NETWORK_LOADING = 'loading';
// Requests in flight across all transports; they share one loading flag.
let inFlight = 0;
// The error or message string from an error response's JSON body, if any.
const errorMessage = async (resp: Response): Promise<string | undefined> => {
	try {
		const body = await resp.json();
		// `{ error: 'text' }`, `{ message: 'text' }` or `{ error: { message: 'text' } }`.
		const message = body?.error?.message ?? body?.error ?? body?.message;
		return typeof message === 'string' && message ? message : undefined;
	} catch {
		return undefined;
	}
};

// What withFetch needs from a transport: its settings and its loading flag.
type FetchTarget = Pick<InternalTransportType, 'config' | 'loading'>;
const withFetch =
	(transport: FetchTarget) =>
	async <K = Params>(
		url: string,
		method: HTTPMethod,
		params: Params | undefined = undefined
	): Promise<TransportResponse<K>> => {
		if (!network.status.online) {
			network.qeueuRefresh();
			return Promise.resolve({ error: 'You seem to be offline :)', status: 404 });
		}
		const isUpload = method.toLowerCase() === 'upload';

		// const { BASE_URL, init = {}, beforeSend } = transport.config;
		const { BASE_URL, init: base = {}, beforeSend } = transport.config;
		const init = { ...base };
		let { fetch: _fetch } = transport.config;

		if (!BASE_URL) {
			console.warn(
				'You did not set the BASE_URL on Transport before invoking methods; this might break your requests. I hope this is deliberate and you are passing url as FQDN plus paths.'
			);
		}
		if (!_fetch && typeof window !== 'undefined') {
			_fetch = window.fetch;
		}
		if (!_fetch) {
			return Promise.resolve({
				error:
					'You seem to be invoking methods on Transport from server; pass down fetch from your view +page.[t/j]s :)',
				status: 500
			});
		}
		const hasBody = ['post', 'put', 'upload'].includes(method.toLowerCase());
		// Copy the headers so beforeSend cannot change the shared config.
		// Headers also accepts a Headers instance or [name, value] pairs.
		const headers: Params = Object.fromEntries(new Headers(base.headers ?? {}).entries());
		beforeSend?.(headers);
		init.headers = headers;

		if (!hasBody) {
			const qs = toQueryString(params);
			url = qs ? `${url}?${qs}` : url;
			init.method = method;
		} else if (isUpload) {
			const formData = params as unknown as FormData;
			formData.append('__client_time', new Date().toISOString());
			// Let fetch set the multipart content-type with its boundary.
			delete headers['content-type'];
			init.body = formData;
			init.method = formData.get('id') ? 'put' : 'post';
		} else {
			const cType = headers['content-type'];
			init.method = method;
			const data = { ...(params || {}), __client_time: new Date().toISOString() };
			init.body = JSON.stringify(data);
			if (cType === contentType.FormURLEncoded) {
				init.body = toQueryString(data);
			}
		}

		const remote = `${BASE_URL}${url}`;
		inFlight += 1;
		transport.loading.value = true;

		try {
			const resp = await _fetch(remote, init);
			const status = resp.status;
			if (!resp.ok) {
				const error = (await errorMessage(resp)) ?? `${url} - ${resp.statusText}`;
				console.log('Error: ', error);
				return { error, status };
			}

			// No Content: nothing to parse, and no `data`, so a store's save or destroy leaves the
			// store as it is (they change it only for a reply with `data`).
			if (status === 204) return { status };
			const result = (await resp.json()) as K;
			return { ...result, status };
		} catch (e: any) {
			const error = e.toString();
			console.log('Fetch error: ', error);
			return { error: 'Fetch error', status: 500 };
		} finally {
			inFlight -= 1;
			if (inFlight === 0) {
				transport.loading.value = false;
			}
		}
	};

/** The HTTP verbs, written once on top of `fetch`. */
abstract class HttpMethods {
	abstract fetch<K>(
		url: string,
		method: HTTPMethod,
		params?: Params
	): Promise<TransportResponse<K>>;

	async upload(url: string, body: Params) {
		return await this.fetch(url, 'upload', body);
	}
	async post<K>(postUrl: string, param: Params): Promise<TransportResponse<K>> {
		return await this.fetch<K>(postUrl, 'post', param);
	}
	async get<K>(getUrl: string, param?: Params): Promise<TransportResponse<K>> {
		return await this.fetch<K>(getUrl, 'get', param);
	}
	async patch<K>(patchUrl: string, param?: Params): Promise<TransportResponse<K>> {
		return await this.fetch<K>(patchUrl, 'patch', param);
	}
	async put<K>(patchUrl: string, param?: Params): Promise<TransportResponse<K>> {
		return await this.fetch<K>(patchUrl, 'put', param);
	}
	async options(optionsUrl: string, param?: Params) {
		return await this.fetch(optionsUrl, 'options', param);
	}
	async delete<K>(deleteUrl: string, param?: Params): Promise<TransportResponse<K>> {
		return await this.fetch<K>(deleteUrl, 'delete', param);
	}
}

class TransportImpl extends HttpMethods implements InternalTransportType {
	loading: UseEvent<boolean> = useEvents<boolean>(NETWORK_LOADING, false);
	cometListeners: Params = {};
	// The HTTP syncer; realtime swaps `syncer` for a socket one once connected.
	readonly httpSyncer: InternalTransportType['syncer'];
	syncer: InternalTransportType['syncer'];

	config: TransportConfig = {
		BASE_URL: '',
		DEBUG: false,
		fetch: typeof window === 'undefined' ? undefined : window.fetch,
		init: {
			method: 'GET',
			mode: 'cors',
			credentials: 'same-origin',
			headers: {
				'content-type': 'application/json'
			}
		},
		beforeSend: () => {}
	};

	socket: any = null;

	constructor(config: TransportConfig) {
		super();
		this.config = { ...this.config, ...config };
		this.httpSyncer = withFetch(this);
		this.syncer = this.httpSyncer;
	}

	get realtimeConnected() {
		return this.syncer !== this.httpSyncer;
	}

	async fetch<K>(
		url: string,
		method: HTTPMethod,
		params: Params | undefined = undefined
	): Promise<TransportResponse<K>> {
		return withFetch(this)<K>(url, method, params);
	}

	async sync<K>(
		url: string,
		method: HTTPMethod,
		params: Params | undefined = undefined
	): Promise<TransportResponse<K>> {
		return this.syncer<K>(url, method, params);
	}

	destroy() {
		this.syncer = this.httpSyncer;
		this.socket?.disconnect();
		this.socket = null;
		this.connecting = null;
	}

	// Shared by every store that switches while the socket is being set up.
	private connecting: Promise<void> | null = null;

	switchToRealTime(): Promise<void> {
		// A socket on the server would be shared by every request; realtime is browser-only.
		if (typeof window === 'undefined') return Promise.resolve();
		const { realTime } = this.config;
		if (!realTime || this.socket) return Promise.resolve();
		this.connecting ??= useRealtime(this).then((socket) => {
			this.socket = socket ?? null;
		});
		return this.connecting;
	}

	onCometsNotify(listener: StoreListener): void {
		const storeListeners: StoreListener[] = this.cometListeners[listener.store] || [];
		if (storeListeners.find((l: StoreListener) => l.listenerID === listener.listenerID)) return;

		storeListeners.push(listener);
		this.cometListeners[listener.store] = storeListeners;
	}

	stopCometsOn(listener: StoreListener) {
		const storeListeners: StoreListener[] = this.cometListeners[listener.store] || [];
		if (!storeListeners.length) return;
		const others = storeListeners.filter(
			(l: StoreListener) => l.listenerID !== listener.listenerID
		);
		this.cometListeners[listener.store] = others;
	}

	onComets(comets: Comet) {
		const { DEBUG } = this.config;
		if (DEBUG) {
			console.log('onComets: ', comets.room, comets.verb, comets.data);
		}
		const listeners = this.cometListeners[comets.room] || [];
		if (!listeners.length) return;
		listeners.forEach((listener: StoreListener) => listener.onComets(comets));
	}
}

/**
 * What `Transport.instance({ fetch, beforeSend })` returns: the shared transport
 * seen through one caller's fetch and beforeSend. It never writes to the shared
 * config, so concurrent server requests cannot pick up each other's fetch or
 * headers. Everything else (loading, realtime, comet listeners) is the shared one.
 */
class ScopedTransport extends HttpMethods implements InternalTransportType {
	readonly config: TransportConfig;

	constructor(
		private readonly base: TransportImpl,
		overrides: Pick<TransportConfig, 'fetch' | 'beforeSend'>
	) {
		super();
		this.config = { ...base.config, ...overrides };
	}

	get loading() {
		return this.base.loading;
	}
	get cometListeners() {
		return this.base.cometListeners;
	}
	get syncer(): InternalTransportType['syncer'] {
		// Once the shared socket is up, sync goes over it; until then, over this fetch.
		return this.base.realtimeConnected ? this.base.syncer : withFetch(this);
	}

	async fetch<K>(url: string, method: HTTPMethod, params?: Params): Promise<TransportResponse<K>> {
		return withFetch(this)<K>(url, method, params);
	}
	async sync<K>(url: string, method: HTTPMethod, params?: Params): Promise<TransportResponse<K>> {
		return this.syncer<K>(url, method, params);
	}
	destroy() {
		this.base.destroy();
	}
	switchToRealTime() {
		return this.base.switchToRealTime();
	}
	onCometsNotify(listener: StoreListener) {
		this.base.onCometsNotify(listener);
	}
	stopCometsOn(listener: StoreListener) {
		this.base.stopCometsOn(listener);
	}
	onComets(comets: Comet) {
		this.base.onComets(comets);
	}
}

const dt = new TransportImpl({} as TransportConfig);
transportsMap['default'] = dt;

const Transport: TransportFactory = {
	configure(config: TransportConfig) {
		if (!config.context) {
			config.context = 'default';
		}
		const transport = new TransportImpl(config);
		transportsMap[config.context] = transport;
		return transport;
	},
	instance(context?: string | TransportInstanceProps) {
		if (['string', 'undefined'].includes(typeof context)) {
			const cntx = context ? context : 'default';
			const transport = transportsMap[cntx as string];
			if (!transport) {
				throw Error('Invalid transport context: ' + cntx);
			}
			return transport;
		} else {
			const {
				fetch,
				context: innerContext = 'default',
				beforeSend
			} = context as TransportInstanceProps;
			const transport = transportsMap[innerContext];
			if (!transport) {
				throw Error('Invalid transport context: ' + innerContext);
			}
			// Per-call view: never write fetch/beforeSend onto the shared transport.
			const overrides: Pick<TransportConfig, 'fetch' | 'beforeSend'> = {};
			if (fetch) overrides.fetch = fetch;
			if (beforeSend) overrides.beforeSend = beforeSend;
			return new ScopedTransport(transport, overrides);
		}
	}
};

export { Transport };
