import { describe, expect, it, vi } from 'vitest';
import { Transport } from '../transport.js';
import type { Params } from '../types/index.js';
import { fakeFetch } from './helpers.js';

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
