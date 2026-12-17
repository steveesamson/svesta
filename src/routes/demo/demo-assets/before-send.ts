import type { Params } from '$lib/index.js';

// Demo-only: the reqres.in API key used by the docs site and demo page.
export const beforeSend = (header: Params) => {
	header['x-api-key'] = 'reqres_0a1deafe155b4aafb7a103de519f33d1';
};
