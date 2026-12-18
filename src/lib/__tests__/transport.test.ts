import { describe, expect, it, vi } from 'vitest';
import { Transport } from '../transport.js';
import type { Params } from '../types/index.js';
import { fakeFetch, okResponse } from './helpers.js';

describe('Transport loading flag', () => {
	it('goes back to false after a request succeeds', async () => {
		const fetch = fakeFetch(() => ({ data: [] }));
		const t = Transport.configure({ BASE_URL: 'http://api.test', context: 'load-ok', fetch });

		await t.get('/users');

		expect(t.loading.value).toBe(false);
	});

	it('goes back to false after a request fails', async () => {
		const fetch = vi.fn(async () => {
			throw new Error('boom');
		});
		const t = Transport.configure({ BASE_URL: 'http://api.test', context: 'load-err', fetch });

		const res = await t.get('/users');

		expect(res.error).toBeTruthy();
		expect(t.loading.value).toBe(false);
	});

	it('stays true while another request is still in flight', async () => {
		let release!: () => void;
		const slow = new Promise<void>((r) => (release = r));
		let calls = 0;
		const fetch = vi.fn(async () => {
			calls += 1;
			if (calls === 1) await slow;
			return { ok: true, status: 200, statusText: 'OK', json: async () => ({}) } as Response;
		});
		const t = Transport.configure({ BASE_URL: 'http://api.test', context: 'load-many', fetch });

		const first = t.get('/slow');
		await t.get('/fast');
		expect(t.loading.value).toBe(true);

		release();
		await first;
		expect(t.loading.value).toBe(false);
	});
});

describe('Transport headers', () => {
	it('does not carry headers set by beforeSend into later requests', async () => {
		const fetch = fakeFetch();
		let first = true;
		const beforeSend = (headers: Params) => {
			if (first) headers['x-once'] = '1';
			first = false;
		};
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'headers-leak',
			fetch,
			beforeSend
		});

		await t.get('/a');
		await t.get('/b');

		const secondHeaders = fetch.mock.calls[1][1]?.headers as Params;
		expect(secondHeaders['x-once']).toBeUndefined();
		const config = t.config.init?.headers as Params;
		expect(config['x-once']).toBeUndefined();
	});

	it('lets beforeSend add headers when init has no headers', async () => {
		const fetch = fakeFetch();
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'headers-none',
			fetch,
			init: { mode: 'cors' },
			beforeSend: (headers: Params) => {
				headers['authorization'] = 'Bearer t';
			}
		});

		await t.get('/a');

		const headers = fetch.mock.calls[0][1]?.headers as Params;
		expect(headers['authorization']).toBe('Bearer t');
	});
});

describe('Transport requests', () => {
	it('uploads with PUT when the form has an id, POST otherwise', async () => {
		const fetch = fakeFetch();
		const t = Transport.configure({ BASE_URL: 'http://api.test', context: 'upload', fetch });

		const withId = new FormData();
		withId.append('id', '5');
		await t.upload('/files', withId as unknown as Params);
		await t.upload('/files', new FormData() as unknown as Params);

		expect(fetch.mock.calls[0][1]?.method).toBe('put');
		expect(fetch.mock.calls[1][1]?.method).toBe('post');
	});

	it("returns the server's error message from an error response", async () => {
		const fetch = vi.fn(
			async () =>
				({
					ok: false,
					status: 422,
					statusText: 'Unprocessable Entity',
					json: async () => ({ error: 'email is taken' })
				}) as Response
		);
		const t = Transport.configure({ BASE_URL: 'http://api.test', context: 'err-body', fetch });

		const res = await t.post('/users', { email: 'a@b.c' });

		expect(res.status).toBe(422);
		expect(res.error).toBe('email is taken');
	});

	it('falls back to the status text when the error body has no message', async () => {
		const fetch = vi.fn(
			async () =>
				({
					ok: false,
					status: 500,
					statusText: 'Server Error',
					json: async () => {
						throw new Error('not json');
					}
				}) as unknown as Response
		);
		const t = Transport.configure({ BASE_URL: 'http://api.test', context: 'err-none', fetch });

		const res = await t.get('/users');

		expect(res.error).toBe('/users - Server Error');
	});

	it('encodes nested GET params as JSON instead of [object Object]', async () => {
		const fetch = fakeFetch();
		const t = Transport.configure({ BASE_URL: 'http://api.test', context: 'nested', fetch });

		await t.get('/users', { where: { age: 3 }, name: 'x' });

		const url = new URL(String(fetch.mock.calls[0][0]));
		expect(url.searchParams.get('where')).toBe('{"age":3}');
		expect(url.searchParams.get('name')).toBe('x');
	});

	it('keeps headers given as a Headers instance', async () => {
		const fetch = fakeFetch();
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'headers-obj',
			fetch,
			init: { headers: new Headers({ 'x-app': 'svesta' }) }
		});

		await t.get('/a');

		const headers = fetch.mock.calls[0][1]?.headers as Params;
		expect(headers['x-app']).toBe('svesta');
	});
});

describe('Transport responses', () => {
	it('answers No Content with just its status', async () => {
		const fetch = vi.fn(
			async () =>
				({
					ok: true,
					status: 204,
					statusText: 'No Content',
					json: async () => {
						throw new SyntaxError('no body');
					}
				}) as unknown as Response
		);
		const t = Transport.configure({ BASE_URL: 'http://api.test', context: 'no-content', fetch });
		expect(await t.post('/x', {})).toEqual({ status: 204 });
	});

	it('reads the message of a JSON error object, as in { error: { message } }', async () => {
		const fetch = vi.fn(async () =>
			okResponse({ error: { code: 'DENIED', message: 'Nope' } }, 403)
		);
		const t = Transport.configure({ BASE_URL: 'http://api.test', context: 'error-object', fetch });
		expect(await t.post('/x', {})).toEqual({ error: 'Nope', status: 403 });
	});
});
