import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { okResponse } from './helpers.js';

vi.mock('socket.io-client', () => ({ io: vi.fn() }));
const { Transport } = await import('../transport.js');
const { useStore } = await import('../store.svelte.js');
const { swapBlobUrls } = await import('../s3/swap.js');

/* ── a stand-in for S3: PUTs go through XMLHttpRequest ── */

type Put = { url: string; headers: Record<string, string>; size: number };
type PutAnswer = { status: number; etag?: string | null; text?: string } | 'network-error';
let puts: Put[] = [];
let answerPut: (put: Put) => PutAnswer = () => ({ status: 200, etag: '"etag"' });

class FakeXHR {
	upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number }) => void) | null } = {
		onprogress: null
	};
	status = 0;
	responseText = '';
	onload: (() => void) | null = null;
	onerror: (() => void) | null = null;
	ontimeout: (() => void) | null = null;
	onabort: (() => void) | null = null;
	private url = '';
	private headers: Record<string, string> = {};
	private etag: string | null = null;
	private aborted = false;
	open(_method: string, url: string) {
		this.url = url;
	}
	setRequestHeader(k: string, v: string) {
		this.headers[k] = v;
	}
	getResponseHeader(name: string) {
		return name.toLowerCase() === 'etag' ? this.etag : null;
	}
	abort() {
		this.aborted = true;
		setTimeout(() => this.onabort?.(), 0);
	}
	send(body: Blob) {
		const put = { url: this.url, headers: this.headers, size: body.size };
		puts.push(put);
		setTimeout(() => {
			if (this.aborted) return;
			const answer = answerPut(put);
			if (answer === 'network-error') return this.onerror?.();
			this.upload.onprogress?.({ lengthComputable: true, loaded: body.size });
			this.status = answer.status;
			this.etag = answer.etag ?? null;
			this.responseText = answer.text ?? '';
			this.onload?.();
		}, 0);
	}
}

/* ── your server: the upload routes and the resource ── */

type Call = { path: string; body: Record<string, unknown>; headers: Record<string, string> };
const serverFor = (
	routes: Record<string, (body: Record<string, unknown>) => [number, Record<string, unknown>]> = {},
	saveFails = false
) => {
	const calls: Call[] = [];
	let n = 0;
	const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
		const path = new URL(String(input)).pathname;
		const body = init?.body ? JSON.parse(String(init.body)) : {};
		calls.push({ path, body, headers: init?.headers as Record<string, string> });
		const route = routes[path];
		if (route) {
			const [status, answer] = route(body);
			return okResponse(answer, status);
		}
		if (path.endsWith('/multipart/presign')) {
			n += 1;
			return okResponse({
				strategy: 'single',
				key: `k/${body.fileName}`,
				url: `https://bucket.test/put/${n}`,
				method: 'PUT',
				headers: { 'Content-Type': body.contentType },
				publicUrl: `https://cdn.test/${body.fileName}`
			});
		}
		if (path.endsWith('/multipart/delete')) return okResponse({}, 204);
		// The resource: save echoes the record with an id.
		if (saveFails) return okResponse({ error: 'db down' }, 500);
		return okResponse({ data: { id: 1, ...(body.data ?? {}) } });
	});
	const routeCalls = (suffix: string) => calls.filter((c) => c.path.endsWith(suffix));
	return { fetch, calls, routeCalls };
};

let ctx = 0;
/** A store on a fresh transport, with the upload routes at /uploads unless told otherwise. */
const setup = (
	opts: {
		routes?: Parameters<typeof serverFor>[0];
		transportS3?: unknown;
		storeS3?: unknown;
		beforeSend?: (h: Record<string, string>) => void;
		saveFails?: boolean;
	} = {}
) => {
	ctx += 1;
	const server = serverFor(opts.routes, opts.saveFails);
	const context = `s3-${ctx}`;
	Transport.configure({
		BASE_URL: 'http://api.test',
		context,
		fetch: server.fetch,
		...(opts.beforeSend ? { beforeSend: opts.beforeSend } : {}),
		...('transportS3' in opts
			? { s3: opts.transportS3 as never }
			: { s3: { endpoint: '/uploads', retryBaseDelayMs: 0 } })
	});
	const store = useStore<{ id?: number } & Record<string, unknown>>(`posts${ctx}`, {
		transportContext: context,
		...(opts.storeS3 !== undefined ? { s3: opts.storeS3 as never } : {})
	});
	return { store, ...server };
};

const picked = (name: string, size = 10, type = 'image/png') =>
	new File(['x'.repeat(size)], name, { type });

/** microform's files: pendings by blob: URL, removed, clear. */
const formFiles = (files: Record<string, File>, removed: string[] = []) => ({
	pendings: Object.fromEntries(
		Object.entries(files).map(([url, file]) => [url, { file, fileName: file.name }])
	),
	removed: new Set(removed),
	clear: vi.fn()
});

beforeEach(() => {
	puts = [];
	answerPut = () => ({ status: 200, etag: '"etag"' });
	vi.stubGlobal('XMLHttpRequest', FakeXHR);
});
afterEach(() => {
	vi.unstubAllGlobals();
});

describe('store.s3', () => {
	it('uploads, swaps the blob: URLs and saves what save maps them to', async () => {
		const { store, routeCalls } = setup();
		const files = formFiles({ 'blob:a': picked('a.png') });
		const media = { html: '<img src="blob:a">', delta: { ops: [{ insert: { image: 'blob:a' } }] } };

		const res = await store
			.s3(files, media)
			.save((m) => ({ html: m.html, json: JSON.stringify(m.delta) }));

		expect(res.error).toBeUndefined();
		expect(res.data).toMatchObject({
			id: 1,
			html: '<img src="https://cdn.test/a.png">',
			json: JSON.stringify({ ops: [{ insert: { image: 'https://cdn.test/a.png' } }] })
		});
		expect(routeCalls('/uploads/multipart/presign')[0].body).toMatchObject({
			fileName: 'a.png',
			contentType: 'image/png',
			size: 10
		});
		expect(puts).toEqual([
			{ url: 'https://bucket.test/put/1', headers: { 'Content-Type': 'image/png' }, size: 10 }
		]);
	});

	it('awaited alone, uploads and resolves with the swapped data, saving nothing', async () => {
		const { store, calls } = setup();
		const res = await store.s3(formFiles({ 'blob:a': picked('a.png') }), { html: 'blob:a' });
		expect(res).toEqual({ data: { html: 'https://cdn.test/a.png' }, status: 200 });
		expect(calls.map((c) => c.path)).toEqual(['/uploads/multipart/presign']);
	});

	it("marks the media list's swapped items as uploaded, without their file", async () => {
		const { store } = setup();
		const file = picked('a.png');
		const res = await store.s3(formFiles({ 'blob:a': file }), {
			media: [
				{ url: 'blob:a', type: 'file', kind: 'image', fileType: 'png', file },
				{ url: 'https://x.test/b.png', type: 'url', kind: 'image', fileType: 'png' }
			]
		});
		expect(res.data?.media).toEqual([
			{
				url: 'https://cdn.test/a.png',
				type: 'url',
				kind: 'image',
				fileType: 'png',
				uploaded: true
			},
			{ url: 'https://x.test/b.png', type: 'url', kind: 'image', fileType: 'png' }
		]);
	});

	it('puts nothing in the store when awaited without save', async () => {
		const { store } = setup();
		await store.s3(formFiles({ 'blob:a': picked('a.png') }), { id: 7, src: 'blob:a' });
		expect(store.result.data).toBeUndefined();
	});

	it('saves straight away when there is nothing to upload', async () => {
		const { store, calls } = setup();
		const res = await store.s3(undefined, { title: 'Hi' }).save();
		expect(res.data).toMatchObject({ id: 1, title: 'Hi' });
		expect(calls.map((c) => c.path)).toEqual([expect.stringMatching(/^\/posts\d+$/)]);
		expect(puts).toEqual([]);
	});

	it('runs once, however often it is awaited, and refuses steps added after', async () => {
		const { store, routeCalls } = setup();
		const chain = store.s3(formFiles({ 'blob:a': picked('a.png') }), {});
		await chain;
		await chain;
		expect(routeCalls('/multipart/presign')).toHaveLength(1);
		expect(() => chain.save()).toThrow(/before awaiting/);
	});
});

describe('store.s3 config', () => {
	it("takes the store's endpoint over the transport's, as a path or options", async () => {
		const asPath = setup({ storeS3: '/media' });
		await asPath.store.s3(formFiles({ 'blob:a': picked('a.png') }), {});
		expect(asPath.routeCalls('/media/multipart/presign')).toHaveLength(1);

		const merged = setup({
			transportS3: { endpoint: '/uploads', resolveUrl: (key: string) => `https://img.test/${key}` },
			storeS3: { endpoint: '/media' }
		});
		const res = await merged.store.s3(formFiles({ 'blob:a': picked('a.png') }), { src: 'blob:a' });
		expect(merged.routeCalls('/media/multipart/presign')).toHaveLength(1);
		expect(res.data).toEqual({ src: 'https://img.test/k/a.png' });
	});

	it('answers with an error when no endpoint is set', async () => {
		const { store, calls } = setup({ transportS3: undefined });
		const res = await store.s3(formFiles({ 'blob:a': picked('a.png') }), {}).save();
		expect(res.error).toMatch(/No s3 endpoint/);
		expect(calls).toEqual([]);
	});

	it('sends the transport headers and beforeSend to your routes, never to the bucket', async () => {
		const { store, routeCalls } = setup({ beforeSend: (h) => (h.authorization = 'Bearer t') });
		await store.s3(formFiles({ 'blob:a': picked('a.png') }), {});
		expect(routeCalls('/multipart/presign')[0].headers.authorization).toBe('Bearer t');
		expect(puts[0].headers).toEqual({ 'Content-Type': 'image/png' });
	});
});

describe('store.s3 failures', () => {
	it('answers with the failed files and saves nothing; a retry sends only those', async () => {
		const { store, routeCalls } = setup();
		answerPut = (p) =>
			p.size === 20 ? { status: 403, text: '<Code>AccessDenied</Code>' } : { status: 200 };
		const files = formFiles({ 'blob:a': picked('a.png', 10), 'blob:b': picked('b.png', 20) });
		const chain = () => store.s3(files, { a: 'blob:a', b: 'blob:b' }).save();

		const first = await chain();
		expect(first.error).toMatch(/b\.png/);
		expect(first.status).toBe(403);
		expect(first.failures?.map((f) => [f.blobUrl, f.error.code])).toEqual([['blob:b', 'HTTP']]);
		expect(routeCalls('/posts')).toHaveLength(0);

		answerPut = () => ({ status: 200 });
		const second = await chain();
		expect(second.data).toMatchObject({ a: 'https://cdn.test/a.png', b: 'https://cdn.test/b.png' });
		expect(routeCalls('/multipart/presign').map((c) => c.body.fileName)).toEqual([
			'a.png',
			'b.png',
			'b.png'
		]);
	});

	it('retries a PUT the bucket answered with a 5xx', async () => {
		const { store } = setup();
		let n = 0;
		answerPut = () => (++n === 1 ? { status: 503 } : { status: 200 });
		const res = await store.s3(formFiles({ 'blob:a': picked('a.png') }), {});
		expect(res.error).toBeUndefined();
		expect(puts).toHaveLength(2);
	});

	it('rejects a file validate turns away, without sending it', async () => {
		const { store, calls } = setup({
			storeS3: { endpoint: '/uploads', validate: () => 'Too big' }
		});
		const res = await store.s3(formFiles({ 'blob:a': picked('a.png') }), {});
		expect(res.failures?.[0].error).toMatchObject({ code: 'VALIDATION', message: 'Too big' });
		expect(calls).toEqual([]);
	});

	it('answers 499 when aborted', async () => {
		const { store } = setup();
		const abort = new AbortController();
		abort.abort();
		const res = await store.s3(
			formFiles({ 'blob:a': picked('a.png') }),
			{},
			{ signal: abort.signal }
		);
		expect(res).toEqual({ error: 'Upload aborted', status: 499 });
	});
});

describe('store.s3 multipart', () => {
	const multipart = (partSize: number, partCount: number) => ({
		'/uploads/multipart/presign': () =>
			[200, { strategy: 'multipart', key: 'k/big', uploadId: 'u1', partSize, partCount }] as [
				number,
				Record<string, unknown>
			],
		'/uploads/multipart/signparts': (body: Record<string, unknown>) =>
			[
				200,
				{
					urls: (body.partNumbers as number[]).map((n) => ({
						partNumber: n,
						url: `https://bucket.test/part/${n}`
					}))
				}
			] as [number, Record<string, unknown>],
		'/uploads/multipart/complete': () =>
			[200, { key: 'k/big', publicUrl: 'https://cdn.test/big' }] as [
				number,
				Record<string, unknown>
			],
		'/uploads/multipart/abort': () => [204, {}] as [number, Record<string, unknown>]
	});

	it('signs each part, uploads them and completes with their ETags in order', async () => {
		const { store, routeCalls } = setup({ routes: multipart(4, 3) });
		answerPut = (p) => ({ status: 200, etag: `"e${p.url.split('/').pop()}"` });
		const res = await store.s3(formFiles({ 'blob:big': picked('big.bin', 10) }), {
			src: 'blob:big'
		});

		expect(res.data).toEqual({ src: 'https://cdn.test/big' });
		expect(puts.map((p) => p.size).sort()).toEqual([2, 4, 4]);
		expect(routeCalls('/signparts')).toHaveLength(3);
		expect(routeCalls('/complete')[0].body.parts).toEqual([
			{ partNumber: 1, etag: '"e1"' },
			{ partNumber: 2, etag: '"e2"' },
			{ partNumber: 3, etag: '"e3"' }
		]);
		expect(routeCalls('/abort')).toHaveLength(0);
	});

	it('aborts the multipart upload when a part fails', async () => {
		const { store, routeCalls } = setup({ routes: multipart(4, 3) });
		answerPut = () => ({ status: 200, etag: null });
		const res = await store.s3(formFiles({ 'blob:big': picked('big.bin', 10) }), {});
		expect(res.failures?.[0].error.code).toBe('MISSING_ETAG');
		expect(routeCalls('/abort')[0].body).toMatchObject({ key: 'k/big', uploadId: 'u1' });
		expect(routeCalls('/complete')).toHaveLength(0);
	});
});

describe('store.s3 cleanup', () => {
	it('once saved, deletes files.removed and clears the files', async () => {
		const { store, routeCalls } = setup();
		const files = formFiles({ 'blob:a': picked('a.png') }, ['https://cdn.test/old.png']);
		const res = await store.s3(files, { src: 'blob:a' }).save().cleanup();
		expect(res.error).toBeUndefined();
		expect(res.cleanupError).toBeUndefined();
		expect(routeCalls('/uploads/multipart/delete')[0].body).toMatchObject({
			urls: ['https://cdn.test/old.png']
		});
		expect(files.clear).toHaveBeenCalledOnce();
	});

	it('deletes and clears nothing when the save fails', async () => {
		const { store, routeCalls } = setup({ saveFails: true });
		const files = formFiles({ 'blob:a': picked('a.png') }, ['https://cdn.test/old.png']);
		const res = await store.s3(files, { src: 'blob:a' }).save().cleanup();
		expect(res).toMatchObject({ error: 'db down', status: 500 });
		expect(routeCalls('/multipart/delete')).toHaveLength(0);
		expect(files.clear).not.toHaveBeenCalled();
	});

	it('keeps the save when deleting fails, and says so in cleanupError', async () => {
		const { store } = setup({
			routes: {
				'/uploads/multipart/delete': () => [403, { error: { code: 'DENIED', message: 'Nope' } }]
			}
		});
		const files = formFiles({}, ['https://cdn.test/old.png']);
		const res = await store.s3(files, { title: 'x' }).save().cleanup();
		expect(res.data).toMatchObject({ id: 1, title: 'x' });
		expect(res.cleanupError).toBe('Nope');
		expect(files.clear).toHaveBeenCalledOnce();
	});
});

describe('swapBlobUrls', () => {
	it('leaves the input as it is, and anything but plain data', () => {
		const file = new Blob(['x']);
		const input = { html: '<a href="blob:a">', nested: [{ file }] };
		const out = swapBlobUrls(input, new Map([['blob:a', 'https://cdn.test/a']]));
		expect(out).toEqual({ html: '<a href="https://cdn.test/a">', nested: [{ file }] });
		expect(input.html).toBe('<a href="blob:a">');
		expect(out.nested[0].file).toBe(file);
	});
});
