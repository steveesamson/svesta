// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { useStore } from '../store.svelte.js';
import { useEvents } from '../events.svelte.js';
import { Transport } from '../transport.js';
import { fakeFetch } from './helpers.js';

// Never open a real connection from a test.
vi.mock('socket.io-client', () => ({ io: vi.fn(() => ({ on: vi.fn() })) }));

type Item = { id?: number; name?: string };

describe('on the server (no window)', () => {
	it('does not hand one request’s store data to the next', () => {
		// Request 1 renders with user A's data.
		const first = useStore<Item>('ssr-users', {
			initData: { data: [{ id: 1, name: 'A private' }], recordCount: 1, page: 1, pages: 1 }
		});
		expect(first.result.data).toEqual([{ id: 1, name: 'A private' }]);

		// Request 2 (another user) asks for the same store with no data of its own.
		const second = useStore<Item>('ssr-users');
		expect(second.result.data).toBeUndefined();
		expect(second.result.recordCount).toBe(0);
	});

	it('does not share useEvents values between requests', () => {
		useEvents<string>('ssr-user', 'nobody').value = 'alice';
		expect(useEvents<string>('ssr-user', 'nobody').value).toBe('nobody');
	});

	it('does not share the loading flag between requests', () => {
		useEvents<boolean>('loading', false).value = true;
		expect(useEvents<boolean>('loading', false).value).toBe(false);
	});

	it('does not open a realtime socket', async () => {
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'ssr-rt',
			fetch: fakeFetch(),
			realTime: { transports: ['websocket'] }
		});
		await t.switchToRealTime();
		expect((t as unknown as { socket: unknown }).socket).toBeNull();
	});
});
