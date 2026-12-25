import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFakeSocket, fakeFetch } from './helpers.js';

const socket = makeFakeSocket();
vi.mock('socket.io-client', () => ({ io: vi.fn(() => socket) }));

const { io } = await import('socket.io-client');
const { Transport } = await import('../transport.js');

const realTime = { transports: ['websocket' as const] };

beforeEach(() => {
	vi.mocked(io).mockClear();
	socket.disconnect.mockClear();
});

describe('realtime comets', () => {
	it('delivers comets to store listeners when socket.io calls the handler', async () => {
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'rt',
			fetch: fakeFetch(),
			realTime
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

describe('realtime connection', () => {
	it('connects to the page origin when BASE_URL is relative', async () => {
		const t = Transport.configure({
			BASE_URL: '/api',
			context: 'rt-rel',
			fetch: fakeFetch(),
			realTime
		});

		await t.switchToRealTime();

		expect(io).toHaveBeenCalledWith(window.location.origin, expect.anything());
	});

	it('goes back to fetch when the socket disconnects', async () => {
		const fetch = fakeFetch(() => ({ data: [] }));
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'rt-drop',
			fetch,
			realTime
		});
		await t.switchToRealTime();
		socket.handlers['connect'].call(socket);

		socket.handlers['disconnect'].call(socket, 'transport close');
		await t.sync('/users', 'get');

		expect(fetch).toHaveBeenCalledTimes(1);
		expect(socket.emit).not.toHaveBeenCalled();
	});

	it('lets a per-request instance use its own fetch after a disconnect', async () => {
		const shared = fakeFetch(() => ({ data: [] }));
		const own = fakeFetch(() => ({ data: [] }));
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'rt-scoped',
			fetch: shared,
			realTime
		});
		await t.switchToRealTime();
		socket.handlers['connect'].call(socket);
		socket.handlers['disconnect'].call(socket, 'transport close');

		await Transport.instance({ context: 'rt-scoped', fetch: own }).sync('/users', 'get');

		expect(own).toHaveBeenCalledTimes(1);
		expect(shared).not.toHaveBeenCalled();
	});

	it('disconnects the socket on destroy', async () => {
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'rt-destroy',
			fetch: fakeFetch(),
			realTime
		});
		await t.switchToRealTime();

		t.destroy();

		expect(socket.disconnect).toHaveBeenCalledTimes(1);
	});
});

describe('realtime requests', () => {
	it('sends the request body as `body`, the key appbee reads', async () => {
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'rt-body',
			fetch: fakeFetch(),
			realTime
		});
		await t.switchToRealTime();
		socket.handlers['connect'].call(socket);
		socket.emit.mockClear();

		// The fake socket never answers, so the request is left pending.
		void t.sync('/users', 'post', { data: { name: 'Ann' } });

		expect(socket.emit).toHaveBeenCalledWith(
			'post',
			{
				path: '/users',
				body: { data: { name: 'Ann' }, __client_time: expect.any(String) }
			},
			expect.any(Function)
		);
		socket.handlers['disconnect'].call(socket, 'transport close');
	});

	it('sends GET params in the path, as over HTTP: appbee ignores the body of a GET', async () => {
		const fetch = fakeFetch(() => ({ data: [] }));
		const t = Transport.configure({
			BASE_URL: 'http://api.test',
			context: 'rt-query',
			fetch,
			realTime
		});
		const params = { limit: 1, title: 'B & C', tags: ['a', 'b'] };
		await t.sync('/notes', 'get', params);
		await t.switchToRealTime();
		socket.handlers['connect'].call(socket);
		socket.emit.mockClear();

		void t.sync('/notes', 'get', params);
		void t.sync('/notes', 'get');

		const [method, message] = socket.emit.mock.calls[0];
		expect(method).toBe('get');
		expect(message).toEqual({
			path: String(fetch.mock.calls[0][0]).replace('http://api.test', '')
		});
		expect(socket.emit.mock.calls[1][1]).toEqual({ path: '/notes' });
		socket.handlers['disconnect'].call(socket, 'transport close');
	});
});
