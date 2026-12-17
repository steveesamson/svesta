import { describe, expect, it, vi } from 'vitest';
import { Transport } from '../transport.js';
import type { Params } from '../types/index.js';
import { deferred, fakeFetch, okResponse } from './helpers.js';

const authOf = (fetchMock: ReturnType<typeof vi.fn>, call = 0) =>
	(fetchMock.mock.calls[call][1]?.headers as Params)?.authorization;

describe('Transport.instance({ fetch, beforeSend }) across overlapping requests', () => {
	it('uses each request’s own fetch and beforeSend', async () => {
		Transport.configure({ BASE_URL: 'http://api.test', context: 'ssr-two' });

		// Request A starts first and is still waiting on its response
		// when request B comes in with a different fetch and token.
		const gate = deferred<void>();
		const fetchA = vi.fn(async () => {
			await gate.promise;
			return okResponse({ who: 'a' });
		});
		const fetchB = fakeFetch(() => ({ who: 'b' }));

		const a = Transport.instance({
			context: 'ssr-two',
			fetch: fetchA,
			beforeSend: (h: Params) => (h.authorization = 'Bearer A')
		});
		const b = Transport.instance({
			context: 'ssr-two',
			fetch: fetchB,
			beforeSend: (h: Params) => (h.authorization = 'Bearer B')
		});

		const pendingA = a.get('/me');
		const resB = await b.get('/me');
		gate.resolve();
		const resA = await pendingA;

		// A request that starts after B was set up must still use A's settings.
		const laterA = a.get('/again');
		gate.resolve();
		await laterA;

		expect(fetchA).toHaveBeenCalledTimes(2);
		expect(fetchB).toHaveBeenCalledTimes(1);
		expect(authOf(fetchA, 0)).toBe('Bearer A');
		expect(authOf(fetchA, 1)).toBe('Bearer A');
		expect(authOf(fetchB, 0)).toBe('Bearer B');
		expect(resA).toMatchObject({ who: 'a' });
		expect(resB).toMatchObject({ who: 'b' });
	});

	it('does not change the shared transport', async () => {
		const shared = fakeFetch(() => ({ who: 'shared' }));
		Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'ssr-shared',
			fetch: shared,
			beforeSend: (h: Params) => (h.authorization = 'Bearer shared')
		});
		const perRequest = fakeFetch();

		await Transport.instance({
			context: 'ssr-shared',
			fetch: perRequest,
			beforeSend: (h: Params) => (h.authorization = 'Bearer user')
		}).get('/me');
		await Transport.instance('ssr-shared').get('/me');

		expect(perRequest).toHaveBeenCalledTimes(1);
		expect(shared).toHaveBeenCalledTimes(1);
		expect(authOf(shared)).toBe('Bearer shared');
		expect(Transport.instance('ssr-shared').config.fetch).toBe(shared);
	});

	it('keeps the configured beforeSend when only fetch is passed', async () => {
		Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'ssr-keep',
			beforeSend: (h: Params) => (h.authorization = 'Bearer configured')
		});
		const fetch = fakeFetch();

		await Transport.instance({ context: 'ssr-keep', fetch }).get('/me');

		expect(authOf(fetch)).toBe('Bearer configured');
		expect(String(fetch.mock.calls[0][0])).toBe('http://api.test/me');
	});

	it('shares loading with the shared transport', async () => {
		Transport.configure({ BASE_URL: 'http://api.test', context: 'ssr-loading' });
		const scoped = Transport.instance({ context: 'ssr-loading', fetch: fakeFetch() });
		expect(scoped.loading).toBe(Transport.instance('ssr-loading').loading);
	});

	it('still returns the shared instance for a context name', () => {
		const t = Transport.configure({ BASE_URL: 'http://api.test', context: 'ssr-same' });
		expect(Transport.instance('ssr-same')).toBe(t);
	});
});
