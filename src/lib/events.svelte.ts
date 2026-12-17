/* eslint-disable @typescript-eslint/no-explicit-any */
import type { UseEvent, UseEventProps } from './types/index.js';

// A plain registry of event objects (each holds its own $state), shared by
// every component in the browser. On the server this module lives across
// requests, so nothing is cached there: each call gets its own event.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const eventMap = new Map();
const isServer = () => typeof window === 'undefined';

export const useEvents = <T = any>(type: string, defaultValue?: T): UseEvent<T> => {
	if (!isServer() && eventMap.has(type)) {
		return eventMap.get(type);
	}

	let events = $state<UseEventProps<T>>({ type, data: defaultValue, error: undefined });
	const exported = {
		is(value: T): boolean {
			const { data } = events;
			return data === value;
		},
		get value(): T {
			return events.data as T;
		},
		set value(data: T) {
			events = { type, data };
		},
		get error(): string {
			return events.error as string;
		},
		set error(err: string) {
			events = { type, error: err };
		},
		clear() {
			events = { type };
		}
	};

	if (!isServer()) {
		eventMap.set(type, exported);
	}
	return exported;
};
