import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred, fakeFetch, flush, makeFakeSocket, okResponse, queryOf } from './helpers.js';

const socket = makeFakeSocket();
vi.mock('socket.io-client', () => ({ io: vi.fn(() => socket) }));

const { Transport } = await import('../transport.js');
const { useStore } = await import('../store.svelte.js');

type Item = { id?: number; name?: string };

/** One page of a 100-record list, 10 per page. */
const page = (n: number) => ({
	data: [{ id: n * 100, name: `p${n}` }],
	recordCount: 100,
	page: n,
	limit: 10
});

const pageFromUrl = (url: string) => page(Number(new URL(url).searchParams.get('page') ?? 1));

afterEach(() => {
	vi.useRealTimers();
});

describe('useStore search', () => {
	it('sends one request for a burst of keystrokes, with the last term', async () => {
		vi.useFakeTimers();
		const fetch = fakeFetch(pageFromUrl);
		Transport.configure({ BASE_URL: 'http://api.test', context: 'search', fetch });
		const s = useStore<Item>('search-items', { transportContext: 'search' });

		s.search('a');
		s.search('ab');
		s.search('abc');
		await vi.advanceTimersByTimeAsync(600);

		expect(fetch).toHaveBeenCalledTimes(1);
		expect(queryOf(fetch, 0).search).toBe('abc');
	});

	it('ignores a response that arrives after a newer one', async () => {
		const slow = deferred<Response>();
		const fast = deferred<Response>();
		const fetch = vi.fn().mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise);
		Transport.configure({ BASE_URL: 'http://api.test', context: 'race', fetch });
		const s = useStore<Item>('race-items', { transportContext: 'race' });

		s.filter({ name: 'old' });
		s.filter({ name: 'new' });
		fast.resolve(okResponse({ data: [{ id: 2, name: 'new' }], recordCount: 1, page: 1 }));
		await flush();
		slow.resolve(okResponse({ data: [{ id: 1, name: 'old' }], recordCount: 1, page: 1 }));
		await flush();

		expect(s.result.data).toEqual([{ id: 2, name: 'new' }]);
		expect(s.result.loading).toBe(false);
	});
});

describe('useStore paging', () => {
	it('keeps the filter when moving to the next page', async () => {
		const fetch = fakeFetch(pageFromUrl);
		Transport.configure({ BASE_URL: 'http://api.test', context: 'filter', fetch });
		const s = useStore<Item>('filter-items', { transportContext: 'filter' });

		s.filter({ name: 'bob' });
		await flush();
		await s.next();

		const q = queryOf(fetch, 1);
		expect(q.name).toBe('bob');
		expect(q.page).toBe('2');
	});

	it('does not go before page 1', async () => {
		const fetch = fakeFetch(pageFromUrl);
		Transport.configure({ BASE_URL: 'http://api.test', context: 'prev', fetch });
		const s = useStore<Item>('prev-items', { transportContext: 'prev' });

		await s.sync();
		await s.prev();

		expect(fetch).toHaveBeenCalledTimes(1);
		expect(s.result.page).toBe(1);
	});

	it('does not page to 0 or below', async () => {
		const fetch = fakeFetch(pageFromUrl);
		Transport.configure({ BASE_URL: 'http://api.test', context: 'pageto', fetch });
		const s = useStore<Item>('pageto-items', { transportContext: 'pageto' });

		await s.sync();
		await s.pageTo(0);

		expect(fetch).toHaveBeenCalledTimes(1);
	});
});

describe('useStore after more()', () => {
	const setup = async (context: string) => {
		const fetch = fakeFetch(pageFromUrl);
		Transport.configure({ BASE_URL: 'http://api.test', context, fetch });
		const s = useStore<Item>(`${context}-items`, { transportContext: context });
		await s.sync();
		await s.more();
		expect(s.result.data?.map(({ id }) => id)).toEqual([100, 200]);
		return s;
	};

	it('replaces the list with the results of a search', async () => {
		const s = await setup('more-search');
		vi.useFakeTimers();

		s.search('p1');
		await vi.advanceTimersByTimeAsync(600);

		expect(s.result.data?.map(({ id }) => id)).toEqual([100]);
	});

	it('replaces the list with the results of a filter', async () => {
		const s = await setup('more-filter');

		s.filter({ name: 'p1' });
		await flush();

		expect(s.result.data?.map(({ id }) => id)).toEqual([100]);
	});

	it('adds to the filtered list when more() is called again', async () => {
		const s = await setup('more-again');

		s.filter({ name: 'p' });
		await flush();
		await s.more();

		expect(s.result.data?.map(({ id }) => id)).toEqual([100, 200]);
	});
});

describe('useStore events', () => {
	it('unsubscribes the right handler after an earlier one was removed', async () => {
		const fetch = fakeFetch(() => ({ data: [], recordCount: 0, page: 1 }));
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'events',
			fetch,
			realTime: { transports: ['websocket'] }
		});
		const s = useStore<Item>('event-items', { transportContext: 'events' });
		await s.sync();

		const a = vi.fn();
		const b = vi.fn();
		const offA = s.on('create', a);
		const offB = s.on('create', b);
		offA();
		offB();

		t.onComets({ room: 'event-items', verb: 'create', data: { id: 7 } });
		await flush();

		expect(a).not.toHaveBeenCalled();
		expect(b).not.toHaveBeenCalled();
	});
});

describe('useStore live creates', () => {
	it('adds a created record when store params include paging keys', async () => {
		const fetch = fakeFetch(() => ({ data: [], recordCount: 0, page: 1 }));
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'canadd',
			fetch,
			realTime: { transports: ['websocket'] }
		});
		const s = useStore<Item>('canadd-items', {
			transportContext: 'canadd',
			params: { limit: 10, role: 'admin' }
		});
		await s.sync();

		t.onComets({ room: 'canadd-items', verb: 'create', data: { id: 9, role: 'admin' } });
		await flush();
		t.onComets({ room: 'canadd-items', verb: 'create', data: { id: 10, role: 'user' } });
		await flush();

		expect(s.result.data?.map((r) => r.id)).toEqual([9]);
	});
});

describe('useStore cache in the browser', () => {
	it('still shares one store between components asking for the same key', () => {
		const a = useStore<Item>('browser-shared', {
			initData: { data: [{ id: 1 }], recordCount: 1, page: 1, pages: 1 }
		});
		const b = useStore<Item>('browser-shared');
		expect(b.result).toBe(a.result);
	});
});

describe('useStore save and destroy replies', () => {
	/** A synced store whose writes the server answers with `reply`. */
	const syncedStore = async (name: string, reply: () => Response) => {
		const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
			init?.method === 'get' || !init?.method
				? okResponse({ data: [{ id: 1, name: 'one' }], recordCount: 1, page: 1 })
				: reply()
		);
		Transport.configure({ BASE_URL: 'http://api.test', context: name, fetch });
		const s = useStore<Item>(name, { transportContext: name });
		await s.sync();
		return s;
	};
	const noContent = () =>
		({
			ok: true,
			status: 204,
			statusText: 'No Content',
			json: async () => {
				throw new SyntaxError('no body');
			}
		}) as unknown as Response;

	it('adds or patches the record a reply carries under data', async () => {
		const s = await syncedStore('replies-data', () => okResponse({ data: { id: 2, name: 'two' } }));
		const res = await s.save({ name: 'two' });
		expect(res.message).toMatch(/created/);
		expect(s.result.data).toEqual([
			{ id: 1, name: 'one' },
			{ id: 2, name: 'two', isNew: true }
		]);
	});

	it('leaves the store as it is for a 204 No Content, with no message', async () => {
		const s = await syncedStore('replies-204', noContent);
		expect(await s.save({ name: 'two' })).toEqual({ status: 204 });
		expect(await s.save({ id: 1, name: 'renamed' })).toEqual({ status: 204 });
		expect(await s.destroy({ id: 1 })).toEqual({ status: 204 });
		expect(s.result.data).toEqual([{ id: 1, name: 'one' }]);
	});

	it('leaves the store as it is for an error reply', async () => {
		const s = await syncedStore('replies-error', () =>
			okResponse({ error: { code: 'DENIED', message: 'Nope' } }, 403)
		);
		expect(await s.save({ id: 1, name: 'renamed' })).toMatchObject({ error: 'Nope', status: 403 });
		expect(await s.destroy({ id: 1 })).toMatchObject({ error: 'Nope', status: 403 });
		expect(s.result.data).toEqual([{ id: 1, name: 'one' }]);
	});
});
