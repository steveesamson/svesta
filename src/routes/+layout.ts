import { Transport } from '$lib/transport.js';
import { beforeSend } from './demo/demo-assets/before-send.js';


Transport.configure({ BASE_URL: 'https://reqres.in/api', beforeSend });
export const prerender = true;
