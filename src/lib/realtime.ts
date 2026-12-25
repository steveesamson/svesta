/* eslint-disable @typescript-eslint/no-explicit-any */
import { network } from './network.svelte.js';
import type { Params, HTTPMethod, TransportResponse } from './types/index.js';
import type { Comet, InternalTransportType } from './types/internal.js';
import type { Socket } from 'socket.io-client';
import { toQueryString } from './utils.js';

export const useRealtime = async (
	transport: InternalTransportType
): Promise<Socket | undefined> => {
	try {
		const { io } = await import('socket.io-client');
		const { BASE_URL, DEBUG, realTime = undefined } = transport.config;
		if (!realTime) {
			return;
		}
		const { REALTIME_BASE_URL, ...rt } = realTime;
		// A relative BASE_URL resolves against the page's address.
		const socketUrl = REALTIME_BASE_URL ?? new URL(BASE_URL, globalThis.location?.href).origin;
		const socket = io(socketUrl, rt);
		// The HTTP syncer in place before the socket took over.
		const httpSyncer = transport.syncer;

		socket.on('connect', function () {
			transport.syncer = function <K = Params>(url: string, method: HTTPMethod, params?: Params) {
				if (!network.status.online) {
					network.qeueuRefresh();
					return Promise.resolve({ error: 'You seem to be offline :)', status: 404 });
				}
				return new Promise<TransportResponse<K>>((resolve) => {
					try {
						// As fetch would send it: a GET's params in the path, anything else's in `body`.
						// appbee reads both there, and ignores the `body` of a GET.
						let message: { path: string; body?: Params };
						if (method.toLowerCase() === 'get') {
							const qs = toQueryString(params);
							message = { path: qs ? `${url}?${qs}` : url };
						} else {
							message = {
								path: url,
								body: { ...params, __client_time: new Date().toISOString() }
							};
						}
						socket.emit(method, message, (m: TransportResponse<K>) => {
							if (DEBUG) {
								console.log('RealTime Result: ', { m, method, ...message });
							}
							resolve(m);
						});
					} catch (e: any) {
						if (DEBUG) {
							console.log('RealTime Error: ', { error: e.toString(), url, method, params });
						}
						resolve({ error: e.toString(), status: 500 });
					}
				});
			};
		});
		// Without a connection, emits would wait for a reconnect; use HTTP meanwhile.
		socket.on('disconnect', () => {
			transport.syncer = httpSyncer;
		});
		socket.on('comets', (comets: Comet) => transport.onComets(comets));
		return socket;
	} catch (err) {
		console.log('RealTime initialization error: ', err);
	}
};
