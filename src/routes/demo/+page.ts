// from sveltekit
import { Transport } from '$lib/transport.js';
import type { PageLoad } from './$types.js';
import { resultTransformer } from './demo-assets/transformer.js';
import type { User } from './demo-assets/types.js';
import type { StoreState } from '$lib/index.js';
import { beforeSend } from './demo-assets/before-send.js';

export const load: PageLoad = async ({ fetch, parent }): Promise<StoreState<User[]>> => {
	// In the browser, SvelteKit can run this load before +layout.ts has been
	// imported, so Transport.configure({ BASE_URL }) may not have run yet.
	// Waiting for the parent layout guarantees it has.
	await parent();

	// This could be happening on the server and we have a ref to a fetch
	// implementation, let's use it by passing it to the configure
	// method of Transport

	const transport = Transport.instance({ fetch, beforeSend });

	const { error, ...rest } = await transport.get<User[]>('/users');

	return { ...resultTransformer(rest), error } as StoreState<User[]>;
};
