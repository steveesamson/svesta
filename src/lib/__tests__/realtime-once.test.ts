import { describe, expect, it, vi } from 'vitest';
import { fakeFetch, makeFakeSocket } from './helpers.js';

vi.mock('../realtime.js', () => ({ useRealtime: vi.fn(async () => makeFakeSocket()) }));

const { useRealtime } = await import('../realtime.js');
const { Transport } = await import('../transport.js');

describe('switchToRealTime', () => {
	it('opens one socket when several stores switch at once', async () => {
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'rt-once',
			fetch: fakeFetch(),
			realTime: { transports: ['websocket'] }
		});

		await Promise.all([t.switchToRealTime(), t.switchToRealTime()]);
		await t.switchToRealTime();

		expect(useRealtime).toHaveBeenCalledTimes(1);
	});
});
