import { describe, expect, it, vi } from 'vitest';
import { makeFakeSocket, fakeFetch } from './helpers.js';

const socket = makeFakeSocket();
vi.mock('socket.io-client', () => ({ io: vi.fn(() => socket) }));

const { Transport } = await import('../transport.js');

describe('realtime comets', () => {
	it('delivers comets to store listeners when socket.io calls the handler', async () => {
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'rt',
			fetch: fakeFetch(),
			realTime: { transports: ['websocket'] }
		});
		const onComets = vi.fn();
		t.onCometsNotify({ store: 'users', listenerID: 'l1', onComets });

		await t.switchToRealTime();
		const comet = { room: 'users', verb: 'create', data: { id: 1 } };
		// socket.io calls handlers with the socket as `this`
		socket.handlers['comets'].call(socket, comet);

		expect(onComets).toHaveBeenCalledWith(comet);
	});
});
