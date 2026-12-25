// import { type Writable, writable, get as g } from 'svelte/store';
import { Transport } from './transport.js';
import { debounce, makeName } from './utils.js';
import type {
	StoreState,
	Params,
	StoreProps,
	StoreResultTransformer,
	StoreQueryTransformer,
	Store,
	StoreEvent,
	StoreResult,
	TransportResponse,
	S3Files,
	S3Options,
	S3RunOptions
} from './types/index.js';
import type { Comet, InternalTransportType, WithID } from './types/internal.js';
import { network } from './network.svelte.js';
import { S3Uploader } from './s3/uploader.js';
import { s3Chain } from './s3/chain.js';

const s3Options = (option: string | S3Options | undefined): Partial<S3Options> =>
	typeof option === 'string' ? { endpoint: option } : (option ?? {});

type GetStore<T extends WithID> = {
	name: string;
	params: Params;
	order: string;
	orderBy: string;
	store: StoreState<T>;
	resultKey: string;
	namespace: string;
	reverse: boolean;
	LIMIT: number;
	transportContext: string;
	includes: string;
	resultTransformer: StoreResultTransformer<T>;
	queryTransformer: StoreQueryTransformer;
	s3?: string | S3Options;
};

const transformers: {
	resultTransformer: StoreResultTransformer<WithID>;
	queryTransformer: StoreQueryTransformer;
} = {
	resultTransformer: (raw: Params) => raw as StoreResult<WithID>,
	queryTransformer: (raw: Params) => raw
};

// Store state by resultKey, so components asking for the same list share it.
// Browser only: on the server this module outlives a request, and a cached
// store would hand one user's data to the next request.
const stores: Params = {};
const isServer = () => typeof window === 'undefined';

const getStore = <T extends WithID>({
	name,
	params = {},
	order = 'asc',
	orderBy,
	store,
	resultKey,
	namespace,
	reverse = false,
	LIMIT,
	transportContext = 'default',
	includes = '',
	resultTransformer,
	queryTransformer,
	s3: s3Option
}: GetStore<T>): Store<T> => {
	const { data: initData = [] } = store;

	let offset = 0,
		// Filters stay until the next filter() call; page is sent once.
		filters: Params = {},
		pageParam: number | undefined = undefined,
		// Only the latest sync may write its response to the store.
		syncSeq = 0,
		searchTerm = '',
		insync = initData.length > 0,
		infinite = false,
		page = 1;

	const transport: InternalTransportType | undefined = Transport.instance(transportContext);
	if (!transport) {
		throw Error('Unknown transport context: ' + transportContext);
	}

	const storeName = name,
		listeners: Params = {},
		url = `/${name}`;

	const isLoading = (loading: boolean) => {
		store.loading = loading;
	};
	const search = debounce((s: string) => {
		if (!network.status.online) return;
		insync = false;
		offset = 0;
		page = 1;
		infinite = false; // replace the list, even after more()
		searchTerm = s;
		sync();
	}, 500);

	const filter = (q: Partial<T>) => {
		if (!network.status.online) return;
		insync = false;
		offset = 0;
		page = 1;
		infinite = false; // replace the list, even after more()
		filters = q;
		sync();
	};

	const next = async (): Promise<void> => {
		if (!network.status.online) return;
		const { recordCount, page: curPage = page } = store;
		const nextPage = curPage + 1;
		const _offset = (nextPage - 1) * LIMIT;
		if (_offset >= recordCount) {
			return;
		}

		offset = _offset;
		insync = false;
		infinite = false;
		pageParam = nextPage;
		await sync();
		const { error } = store;
		if (!error) {
			page = nextPage;
		}
	};
	const prev = async (): Promise<void> => {
		if (!network.status.online) return;
		const { recordCount, page: curPage = page } = store;
		const nextPage = curPage - 1;
		const _offset = (nextPage - 1) * LIMIT;
		if (nextPage < 1 || _offset >= recordCount) {
			return;
		}

		offset = _offset;
		insync = false;
		infinite = false;
		pageParam = nextPage;
		await sync();
		const { error } = store;
		if (!error) {
			page = nextPage;
		}
	};
	const pageTo = async (nextPage: number): Promise<void> => {
		if (!network.status.online) return;
		const _offset = (nextPage - 1) * LIMIT;
		const { recordCount } = store;
		if (nextPage < 1 || _offset >= recordCount) {
			return;
		}

		offset = _offset;
		insync = false;
		infinite = false;
		pageParam = nextPage;
		await sync();
		const { error } = store;
		if (!error) {
			page = nextPage;
		}
	};

	const more = async (): Promise<void> => {
		if (!insync) {
			return console.log('Store not prefetched!');
		}
		if (!network.status.online) return;

		const _offset = page * LIMIT;
		const { recordCount, loading } = store;
		if (_offset >= recordCount || loading) {
			return;
		}
		const nextPage = page + 1;
		offset = _offset;
		insync = false;
		infinite = true;
		pageParam = nextPage;
		await sync();
		const { error } = store;
		if (!error) {
			page = nextPage;
		}
	};

	const prepQuery = (): Params => {
		let newQuery: Params = { ...params, limit: LIMIT, offset, ...filters, orderDirection: order };
		if (pageParam !== undefined) {
			newQuery.page = pageParam;
		}
		if (orderBy) {
			newQuery.orderBy = orderBy;
		}
		if (includes) {
			newQuery.includes = includes;
		}
		if ('limit' in params && !params.limit) {
			delete newQuery.limit;
		}

		if (searchTerm) {
			newQuery = { ...newQuery, search: searchTerm };
		}
		pageParam = undefined;
		return queryTransformer(newQuery);
	};

	const mutateMany = (dataIn: StoreResult<T>) => {
		const { recordCount, data = [], page, pages: _pgs, limit } = dataIn;
		if (limit && limit !== LIMIT) {
			// Use limit from API
			LIMIT = limit;
		}
		if (reverse) {
			data.reverse();
		}
		const { data: staleData } = store;
		const newData = infinite
			? reverse
				? [...data, ...(staleData || [])]
				: [...(staleData || []), ...data]
			: data;

		const pages = _pgs ? _pgs : recordCount ? Math.ceil(recordCount / LIMIT) : 0;
		store.data = newData;
		store.page = page;
		store.pages = pages;
		store.loading = false;
		store.error = null;
		store.recordCount = recordCount;
		insync = true;
	};
	const mutateRemove = async (inData: T) => {
		if (!insync) {
			return;
		}

		const exists = await find(inData.id);
		if (exists) {
			const { data: oldData = [], recordCount: oldRecordCount } = store;
			const recordCount = oldRecordCount - 1;
			const data = oldData.filter((e: T) => e.id != inData.id);
			const pages = recordCount ? Math.ceil(recordCount / LIMIT) : 0;
			store.data = data;
			store.page = page;
			store.pages = pages;
			store.loading = false;
			store.recordCount = recordCount;
		}
	};

	const mutateAdd = async (inData: T) => {
		if (!insync) {
			return;
		}
		const exists = await find(inData.id);
		if (exists) {
			return;
		}
		inData = { ...inData, isNew: true };
		const { data: staleData, recordCount: oldRecordCount } = store;
		const data = reverse
			? [...(staleData || []), inData]
			: order === 'asc'
				? [...(staleData || []), inData]
				: [inData, ...(staleData || [])];
		const recordCount = oldRecordCount + 1;
		const pages = recordCount ? Math.ceil(recordCount / LIMIT) : 0;
		store.data = data;
		store.page = page;
		store.pages = pages;
		store.loading = false;
		store.recordCount = recordCount;
	};
	const mutatePatch = (inData: T) => {
		if (!insync) {
			return;
		}
		const { data: staleData } = store;
		const data = (staleData || []).map((rec: T) =>
			rec.id == inData.id ? { ...rec, ...inData } : rec
		);
		store.data = data;
	};

	const sync = async (initData?: StoreResult<T>) => {
		if (initData) {
			return mutateMany(initData);
		}
		if (!network.status.online) return;
		if (insync) return;
		const qry = prepQuery();
		const seq = ++syncSeq;
		isLoading(true);
		const { error, ...others } = await transport.sync(url, 'get', { ...qry });
		if (seq !== syncSeq) {
			// A newer sync started while this one was in flight.
			return;
		}

		if (error) {
			store.error = error;
			store.loading = false;
		}
		if (!error && others) {
			const res = resultTransformer(others) as StoreState<T>;
			mutateMany(res);
		}
		isLoading(false);
	};

	const post = async <K>(postUrl: string, changes: Params): Promise<TransportResponse<K>> => {
		const hasData = 'data' in changes;
		const payload = hasData ? changes : { data: changes };
		return await transport.post<K>(`${url}${postUrl}`, payload);
	};
	const get = async <K>(getUrl: string, param: Params): Promise<TransportResponse<K>> => {
		return await transport.get<K>(`${url}${getUrl}`, param);
	};
	const destroy = async (where: T) => {
		const _url = `${url}/${where.id}`;
		const { error, status, data } = await transport.sync(_url, 'delete', where);
		// Only a record the server sent back leaves the store: an error, or a reply without
		// `data` (such as 204 No Content), changes nothing.
		if (!error && data) {
			mutateRemove(data as T);
			const message = `${makeName(storeName)} was successfully destroyed.`;
			return { data: data as T, status, message };
		}
		return { error, status };
	};
	const save = async (changes: T): Promise<TransportResponse<T>> => {
		const hasData = 'data' in changes;
		const delta = hasData ? changes.data : changes;
		const payload = hasData ? changes : { data: changes };
		const mtd = delta.id ? 'put' : 'post',
			_url = delta.id ? `${url}/${delta.id}` : url;
		const { error, status, data } = await transport.sync(_url, mtd, payload);

		let message;

		// Only a record the server sent back goes into the store: an error, or a reply without
		// `data` (such as 204 No Content, which the transport answers as `{ status }`), changes
		// nothing. This is the one way an s3 chain reaches the store too: its `.save` is this save.
		if (!error && data) {
			if (mtd === 'put') {
				mutatePatch(data as T);
				message = `${makeName(storeName)} was successfully updated.`;
			} else {
				mutateAdd(data as T);
				message = `${makeName(storeName)} was successfully created.`;
			}
		}
		return { error, data: data as T, status, message };
	};

	const find = async (value: string, key = 'id'): Promise<T | undefined> => {
		if (!insync) {
			await sync();
		}
		const { data = [] } = store;
		return data.find((v: Params) => v[key] == value);
	};
	const despace = (_data: Params) => transport.post(`${url}/despace`, _data);
	const upload = (file: Params) => transport.upload(`${url}/upload`, file);

	// One uploader per store, made on first use: it keeps the files that went up, so running a
	// failed chain again sends only the rest. The store's s3 options override the transport's.
	// The uploader talks to the upload routes through `transport.post` and to the bucket through
	// XMLHttpRequest; neither writes to the store. Only `save`, below in the chain, does.
	let uploader: S3Uploader | undefined;
	const getUploader = (): S3Uploader | string => {
		if (uploader) return uploader;
		const options = { ...s3Options(transport.config.s3), ...s3Options(s3Option) };
		if (!options.endpoint) {
			return `No s3 endpoint for ${storeName}: set s3 on Transport.configure or useStore`;
		}
		uploader = new S3Uploader((path, body) => transport.post(path, body), options as S3Options);
		return uploader;
	};
	const s3 = <D>(files: S3Files | undefined, data: D, run?: S3RunOptions) =>
		s3Chain<T, D>({ uploader: getUploader, save }, files, data, run);
	const on = (event: StoreEvent, handler: (data: T) => void) => {
		const events = listeners[event] || [];
		events.push(handler);
		listeners[event] = events;
		return () => {
			const index = listeners[event].indexOf(handler);
			if (index >= 0) listeners[event].splice(index, 1);
		};
	};

	const notify = (event: StoreEvent, data: T) => {
		(listeners[event] || []).forEach((f: (data: T) => void) => f(data));
	};
	const startListening = () => {
		// Query keys that shape the list rather than describe a record.
		const listKeys = ['limit', 'offset', 'page', 'orderBy', 'orderDirection', 'search', 'includes'];
		const canAdd = (_data: Params) =>
			Object.keys(params)
				.filter((key) => !listKeys.includes(key))
				.every((key) => params[key] == _data[key]);
		const storeTracker = {
			store: namespace,
			listenerID: resultKey,
			async onComets(comet: Comet) {
				if (comet.room !== namespace) {
					return console.log(`${comet.room} is not ${namespace}`);
				}
				let exists;
				switch (comet.verb) {
					case 'refresh':
						mutateMany(comet.data as StoreState<T>);
						notify(comet.verb, comet.data.data); //on hold
						break;
					case 'update':
						// console.log('onComets: ', comet.room, comet.verb, comet.data, params);
						exists = await find(comet.data.id);
						if (exists) {
							mutatePatch(comet.data as T);
							notify(comet.verb, comet.data as T);
						}
						break;

					case 'create':
						// console.log('onComets: ', comet.room, comet.verb, comet.data, params);
						if (canAdd(comet.data)) {
							exists = await find(comet.data.id);
							if (!exists) {
								mutateAdd(comet.data as T);
								notify(comet.verb, comet.data as T);
							}
						}
						break;

					case 'destroy':
						exists = await find(comet.data.id);
						if (exists) {
							mutateRemove(comet.data as T);
							notify(comet.verb, comet.data as T);
						}
						break;
				}
			}
		};
		transport.onCometsNotify(storeTracker);
	};
	const { realTime } = transport.config;
	if (realTime) {
		transport.switchToRealTime();
		startListening();
	}

	return {
		get result() {
			return store;
		},
		sync,
		on,
		search,
		next,
		prev,
		more,
		pageTo,
		post,
		get,
		destroy,
		save,
		find,
		add: mutateAdd,
		patch: mutatePatch,
		remove: mutateRemove,
		filter,
		despace,
		upload,
		s3,
		debug: () => console.log(params, order)
	};
};

export const useStore = <T extends WithID>(
	resourceName: string = '',
	props?: StoreProps<T>
): Store<T> => {
	const {
		params,
		namespace,
		orderAndBy,
		initData,
		resultTransformer,
		queryTransformer,
		transportContext,
		includes,
		s3
	}: StoreProps<T> = {
		...{
			params: {},
			namespace: resourceName,
			orderAndBy: 'asc',
			transportContext: 'default',
			includes: '',
			initData: {} as StoreResult<T>,
			resultTransformer: transformers.resultTransformer as StoreResultTransformer<T>,
			queryTransformer: transformers.queryTransformer
		},
		...(props ?? {})
	};

	let orderBy = '',
		order;
	const reverse = resourceName.indexOf('~') === 0;
	resourceName = resourceName.indexOf('/') === 0 ? resourceName.substring(1) : resourceName;

	if (orderAndBy) {
		const [ord = 'asc', by = ''] = orderAndBy.split('|');
		order = ord;
		orderBy = by;
	}

	order = (order || 'asc').toLowerCase();
	const keyMap = { order, orderBy, transportContext, ...params };
	if (orderBy) {
		keyMap.orderBy = orderBy;
	}

	const resultKey = `/${resourceName}/${JSON.stringify(keyMap)}/${includes}`;
	const store = isServer() ? undefined : stores[resultKey];

	resourceName = resourceName.replace('~', '');
	const nsp = namespace.indexOf('/') === 0 ? namespace.substring(1) : namespace;
	const NS = nsp.replace('~', '');

	// Prevent updates
	const { initData: indata } = props || {};
	if (store && !indata) {
		const { limit = 25 } = store as StoreState<T>;
		return getStore<T>({
			name: resourceName,
			params,
			order,
			orderBy,
			store,
			resultKey,
			namespace: NS,
			reverse,
			LIMIT: limit,
			transportContext,
			includes,
			resultTransformer,
			queryTransformer,
			s3
		});
	}
	const defaultStoreData = {
		data: undefined,
		recordCount: 0,
		pages: 0,
		page: 1,
		limit: 25,
		loading: false,
		error: null
	} as StoreResult<T>;

	const fusedState = { ...defaultStoreData, ...initData };
	const newStore: StoreState<T> = $state<StoreState<T>>(fusedState);
	if (!isServer()) {
		stores[resultKey] = newStore;
	}
	const { limit = 25 } = fusedState;

	return getStore<T>({
		name: resourceName,
		params,
		order,
		orderBy,
		store: newStore,
		resultKey,
		namespace: NS,
		reverse,
		LIMIT: limit,
		includes,
		transportContext,
		resultTransformer,
		queryTransformer,
		s3
	});
};

export const useGlobalResultTransformer = <T extends WithID>(
	transformer: StoreResultTransformer<T>
) => {
	transformers.resultTransformer = transformer;
};
export const useGlobalQueryTransformer = (transformer: StoreQueryTransformer) => {
	transformers.queryTransformer = transformer;
};
