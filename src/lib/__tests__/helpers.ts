import { vi } from 'vitest';

export type FakeBody = Record<string, unknown>;

export const okResponse = (body: FakeBody, status = 200) =>
	({
		ok: status >= 200 && status < 300,
		status,
		statusText: status === 200 ? 'OK' : 'Error',
		json: async () => body
	}) as unknown as Response;

/** A fetch mock that answers every call with the body `respond` returns for that URL. */
export const fakeFetch = (respond: (url: string, init?: RequestInit) => FakeBody = () => ({})) =>
	vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
		okResponse(respond(String(input), init))
	);

/** A promise you resolve by hand, to control the order responses arrive in. */
export const deferred = <T>() => {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
};

/** Let pending promise callbacks run. */
export const flush = () => new Promise((r) => setTimeout(r, 0));

/** Query string of the nth fetch call as an object. */
export const queryOf = (fetchMock: ReturnType<typeof vi.fn>, call: number) => {
	const url = new URL(String(fetchMock.mock.calls[call][0]));
	return Object.fromEntries(url.searchParams.entries());
};

/** Stand-in for a socket.io client socket that records handlers. */
export const makeFakeSocket = () => {
	const handlers: Record<string, (...args: unknown[]) => void> = {};
	const socket = {
		handlers,
		connected: false,
		on(event: string, handler: (...args: unknown[]) => void) {
			handlers[event] = handler;
			return socket;
		},
		emit: vi.fn(),
		disconnect: vi.fn()
	};
	return socket;
};
