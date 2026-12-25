<svelte:head>

<title>Svesta Home & Docs</title>
<meta property="og:type" content="svesta home" />
<meta property="og:title" content="Svesta home" />
</svelte:head>

<!-- Generated from README.md by `pnpm docs:sync`. Edit README.md instead. -->

# svesta

`svesta` - is a tiny `sve`lte `sta`te management library for `svelte/sveltekit`.

## Installation

```bash
# In your project directory
npm install svesta

or

# In your project directory
pnpm add svesta
```

## Upgrading from 1.3.0

Bug fixes only; no code changes are needed:

- **Lists keep their filters, search and paging over the realtime socket.** A `GET`'s params now go in the path, as over HTTP. Before, they went in the message's `body`, which [appbee](https://steveesamson.github.io/appbee) ignores for a `GET`, so a store got every record once the socket connected.
- **`.search` and `.filter` replace the list after `.more`.** Before, they added their results to it.

## Upgrading from 1.2.1

- **S3 uploads call new route paths.** `/presign` is now `/multipart/presign`, `/multipart/sign-parts` is now `/multipart/signparts`, and `/delete` is now `/multipart/delete`; `/multipart/complete` and `/multipart/abort` are unchanged. Move those three routes on your server, or use [appbee](https://steveesamson.github.io/appbee)'s `use.media`, which serves these paths. See S3 uploads.

## Upgrading from 1.0.4

Code written for 1.0.4 keeps working without changes. A few behaviors changed, mostly bug fixes:

- **`Transport.instance({ fetch, beforeSend })` no longer changes the shared transport.** In 1.0.4, those values stuck for every later request. If you used it to add headers (an auth token, say) to all requests, including `useStore` ones, set `beforeSend` in `Transport.configure` instead. See Per-request `instance({ fetch, beforeSend })`.
- **On the server, `useStore` and `useEvents` no longer share instances between calls, and realtime does not start.** The browser is unchanged. See Server-side rendering (SSR).
- **`.on` returns a function that removes the listener.** Code that only calls `.on` is unaffected. Only code that implements `.on` itself (a mock `Store`, say) needs to return a function.
- **Error responses:** `error` is the server's `error` or `message` from the response body when there is one, otherwise `"<path> - <status text>"` as before.
- **`.filter` stays in place while paging, and `.search` waits 500ms after the last call before it requests.** A response that arrives after a newer one is ignored.
- **Fixes:** realtime `create`/`update`/`destroy` events reach stores again, `loading` goes back to `false`, `.prev` and `.pageTo` stop at page 1, uploads use `PUT` when the form has an `id`, and nested `GET` params are sent as JSON.

There are 6 major exported components in `svesta`, they are:

- `Transport`: This allows the creation of requests, which starts as `fetch` but could migrate to `WebSocket`, especially, when `Transport` is `configure`d with a realTime as in `{ realTime: { transport:['websocket','polling'],... } }`. `realTime` accepts valid valid `socket.io-client` props.

- `useStore`: The main component of `svesta`. It is responsible for creating reactive stores for providing a `REST`ful interface for any `REST` API while supporting real-time data exchanges.

- `Resource`: `Resource` is a `svelte` component, which helps manage the network and resolution of promises to notify of `loading`, `errors` or `data` availability on success.

- `useEvents`: This allows components exchange informations in a reliable manner, using events.

- `network`: `network` allows the determination of network states. It exposed a `status` attribute that helps you do that. For instance, when `network.status.online` is `true => online` and `false => offline`.

- `Offline`: A `svelte` component, which displays its `children` when `network.status.online` is `false`. It helps in monitoring network activities.

Let us examine each component in detail.

### 1. Transport

`Transport` is useful in requesting any arbitrary HTTP(S) endpoint. `Transport` exposes 2 methods, `configure` and `instance`:

- `configure`: It allows the customization of HTTP(S) requests. Such customization could be achieved as below, especially in your `+layout.[t|j]s`:

```ts
import { type TransportConfig, Transport } from 'svesta';

const configOptions: TransportConfig = {
	// Log out details or not. Default is false.
	DEBUG: true,
	// Set the base URL. Default is ''.
	BASE_URL: 'https://some-base-url',
	// External fetch implementation could be passed.
	// Default is undefined.
	// For a load function's fetch, use Transport.instance({ fetch })
	// instead: configure is shared by every request on the server.
	fetch: window.fetch,
	// Allow or disallow migration to web socket.
	// Default is undefined.
	realTime: {
		// Optional URL specifically for realTime
		// especially if it defers from the BASE_URL
		// Defaults to the BASE_URL's origin; a relative BASE_URL
		// resolves against the page's address
		REALTIME_BASE_URL: 'https://some-socket-base-url',
		transports: ['websocket'],
		// Set data to be shared with the backend/server
		// Defaults is undefined
		auth: (cb: (tok: any) => void) => {
			cb({ token: 'some-token' });
		}
	},
	// Allows the override of the base fetch RequestInit.
	// Default is undefined.
	// headers may be a plain object, a Headers instance
	// or [name, value] pairs.
	init: RequestInit,
	// If you do not want the transport to be a top-level(default)
	// one, tag it with a context
	// This allows you have multiple transport instances.
	context: 'news', // This is used in accessing the instance later
	// A function that allows user set headers before sending requests.
	// It gets a fresh copy of the headers for each request.
	beforeSend(headers: Params) {
		headers['some-header'] = 'some-header-value';
	},
	// S3 uploads for every store on this transport: where your
	// upload routes are, under BASE_URL, or the full S3Options.
	// See "S3 uploads" under useStore. Default is undefined.
	s3: '/uploads'
};

Transport.configure(configOptions);
```

> Best practices favors doing all your Transport configuration in the `+layout.[t|j]s` in a manageable way. While `Transport.configure` could be done within your view's `$effect` or in your `+page.[j|t]s`, the recommended place to do the setupu is the `+layout.[j|t]s` like below:

#### In +layout.ts

```ts
import { Transport } from 'svesta';

// This is configured on the default context
Transport.configure({ BASE_URL: 'https://reqres.in/api' });

export const prerender = true;
```

> In the browser, SvelteKit can run a page's `load` before the layout's `+layout.[t|j]s` has been imported, so the `Transport.configure` call there may not have run yet. A `load` that uses `Transport` should first `await parent()`, as in the examples below.

- `instance`: By default, `Transport` creates a `default` instance, which gets returned when no argument is passed to `instance`. If you do not want the transport to be a top-level(default) one, tag it with a context. This allows you have multiple transport instances. The field is also used in accessing the instance later. `instance` accepts either a `TransportInstanceProps` type.

```ts
import { Transport } from 'svesta';
// Just for news, as configured above
const newsTransport = Transport.instance('news');
```

#### In +page.[t|j]s

Transport `instance` plays well with `+page.[t|j]s` allowing us to specify what `fetch` to use.

##### Default context

```ts
// from sveltekit
import { Transport } from 'svesta';
import type { PageLoad } from './$types.js';
import { resultTransformer } from '..';

export const load: PageLoad = async ({ fetch, parent }) => {
	// In the browser, SvelteKit may run this load before +layout.ts is
	// imported. Wait for the layout so Transport.configure has run.
	await parent();

	// This runs on the server and in the browser. Pass this request's
	// fetch to instance(); it is used only by the returned transport.

	//Default transport
	const transport = Transport.instance({ fetch });

	const { error, ...rest } = await transport.get('/users');

	return { ...resultTransformer(rest), error };
};
```

##### News context

```ts
// from sveltekit
import { Transport } from 'svesta';
import type { PageLoad } from './$types.js';
import { resultTransformer } from '..';

export const load: PageLoad = async ({ fetch, parent }) => {
	// Wait for +layout.ts so the 'news' context is configured in the browser too
	await parent();

	// This is happening on the server/client and we have a ref to a fetch
	// implementation, let's use it by passing it to the configure
	// method of Transport

	// Scoped only for news
	// Must have been configured too

	// Let's even use beforeSend
	const token = 'some-token';
	const beforeSend = (headers: Params) => {
		headers['authorization'] = `Bearer ${token}`;
	};
	const transport = Transport.instance({ context: 'news', fetch, beforeSend });

	const { error, ...rest } = await transport.get('/users');

	return { ...resultTransformer(rest), error };
};
```

#### Per-request `instance({ fetch, beforeSend })`

`Transport.instance({ fetch, beforeSend })` returns a transport that uses the `fetch` and `beforeSend` you pass **for that object only**. It does not change the transport you set up with `Transport.configure`, so the next `Transport.instance()` or `useStore` call gets the configured `fetch` and `beforeSend` again. The returned object shares everything else with the configured transport: `BASE_URL`, `init`, `loading`, and the realtime socket.

> Behavior change: versions up to 1.0.4 wrote the passed `fetch` and `beforeSend` onto the shared transport, so they stuck for every later request. If you relied on that to add headers (an auth token, say) to all requests, including those made by `useStore`, set `beforeSend` in `Transport.configure` instead. `beforeSend` runs before each request, so it can read the current token each time.

`Transport` competently handles `GET`, `POST`, `PUT`, `PATCH`, `OPTIONS` and `DELETE` HTTP methods via the exposed methods: `.get`, `.post`, `.put`, `.patch`, `.delete`, `.options` and `.upload`. An example could look like the following:

```ts
// Using the default instance
const { error, data } = await Transport.instance().post('/users', {
	name: 'Name',
	address: 'Some address'
});
```

```ts
// Using some context(news) instance
const newsTransport = Transport.instance('news');
const { error, data } = await newsTransport.post('/users', {
	name: 'Name',
	address: 'Some address'
});
```

> Note that you must have configured the `news` transport `context` before using it like so:

```ts
Transport.configure({context:'news',....});
```

Requests and responses:

- `GET` and `DELETE` params go in the query string. Nested values (objects and arrays) are sent as JSON, e.g. `?where=%7B%22age%22%3A3%7D` for `{ where: { age: 3 } }`.
- `.upload` takes a `FormData`. It sends a `PUT` when the form has an `id` field and a `POST` otherwise.
- Every response includes `status`. When the server answers with an error status, `error` is the message from its JSON body if there is one, otherwise `"<path> - <status text>"`. The message is read from `{ "error": "…" }`, `{ "message": "…" }` or `{ "error": { "message": "…" } }`.
- A successful response's JSON body is spread into the result, next to `status`: `{ data, …, status }`.
- A `204 No Content` response has no body to read: the result is just `{ status: 204 }`, with no `data` and no `error`.

`Transport` also exposes a `loading` flag. It is `true` while any request is in flight and goes back to `false` when the last one finishes, whether it succeeded or failed.

With `realTime` set, requests go over the socket once it connects. A `GET` sends its params in the path (`{ path: '/users?limit=10' }`), as over HTTP; other requests send theirs in `body`. If the socket disconnects, requests go over HTTP until it reconnects.

### 2. Server-side rendering (SSR)

On the server, one copy of `svesta` serves every user's request, so anything kept at module level is shared between users. To keep one user's data and credentials out of another user's page:

- **Pass request-specific settings to `instance`, not `configure`.** In a `load` function, use `Transport.instance({ fetch, beforeSend })` and make your requests with the object it returns. Keep `Transport.configure` for settings that are the same for everyone (`BASE_URL`, `init`, `realTime`, a `beforeSend` that reads a browser-only token). Calling `Transport.configure({ fetch })` with a request's `fetch` on the server replaces the shared transport for all requests.
- **`useStore` does not cache on the server.** In the browser, components that call `useStore` with the same resource and options share one store. On the server, each call gets a new store, so data loaded for one request is never served to another. Load server data in `load` and pass it to `useStore` as `initData`.
- **`useEvents` does not cache on the server.** In the browser, `useEvents('x')` returns the same event everywhere. On the server, each call returns a new event with the default value, so one component cannot pass a value to another during server rendering. The `loading` flag that `Transport` sets is one of these events, so server-rendered HTML always shows `loading` as `false`.
- **Realtime starts only in the browser.** `realTime` is ignored on the server; the socket connects once the page runs in the browser.

### 3. useStore

If the target of requests are `REST`ful APIs, then the appropriate component from `svesta` is the `useStore`. `useStore` defines 2 parameters:

- `resourceName`: This is a `string` that represents the name or path of REST resource. This is required.
- `storeOption`: This is a `StoreProps<T>`, explained in detail below. This is optional.

> Note: `useStore` uses `Transport` under the hood, therefore, configurations set on `Transport.configure` also affect `useStore`.

```ts
import { type StoreProps, useStore } from 'svesta';

// Create a store props
const usersProps: StoreProps<User> = {
	// Parameters. Default {}
	params: {},
	// Query order asc, desc or [asc|desc]|<field>
	// e.g "desc|id". Default is 'asc'
	orderAndBy: 'asc',
	// namespace allows you proxy a resource with another name
	// E.g. 'profile' could still be used as 'users' namespace.
	// That is profile is not known to you system but 'users'
	// namespace defaults to ''.
	namespace: '',
	// You can pre-populate a store by passing `initData`
	// of StoreState<T> type
	// It defaults to {}
	initData: {},
	// includes helps control what fields are returned
	// It is pipe-separated string of resource names.
	// resource name is comma-saparate string of fields
	// E.g. 'users:name, age, gender | accounts: accountId, balance' where
	// users and accounts are resource names and their fields are listed after `:`
	// The above example is for when there are relationship
	// in multiple resources(join).
	// It defaults to ''.
	includes: '',
	// resultTransformer is a StoreResultTransformer type, a function you can pass
	// to intercept and convert the data from your API to what
	// `useStore` understands, the StoreState type.
	// This is important when using the `.sync` method of store
	// to synchronize/fetch data from your APIs.
	// It accepts the raw data from your API and
	// returns the transformed data. See transformer.js above.
	// It defaults to undefined
	resultTransformer: undefined,
	// queryTransformer is a StoreQueryTransformer type, a function you can pass
	// to intercept and convert your query to what your API expects.
	// This is important when using the `.sync` method of store
	// to synchronize/fetch data from your APIs.
	// It accepts the raw query and
	// returns the transformed query for your API.
	// It defaults to undefined
	queryTransformer: undefined,
	//Specifies transport context
	transportContext: undefined,
	// S3 uploads for this store, overriding the transport's s3:
	// the route path or the S3Options. See "S3 uploads" below.
	s3: undefined
};

// Let's create a users store
const users = useStore(
	// resource name, not path please. Required
	'users',
	// store props. Optional
	usersProps
);

// Of all the store arguments, the `resource name/path` is mandatory
// StoreProps is optional and could be omitted, for instance:
const people = useStore('users');
```

`useStore` maintains its internal structure as a `StoreState<T>`. In our example above, `T` is `User`. The structure as as shown below:

```ts
type StoreState<T> = {
	// result target
	data: T[];
	// total record count
	recordCount: number;
	// Number of pages for limit per page
	pages?: number;
	// What page number are we on?
	page?: number;
	// Record per page
	limit?: number;
	// Are we processing network?
	loading?: boolean;
	// Are there error based on request
	error?: string | null | undefined;
	// Params that produced result or error
	params?: Params;
	transportContext?: string;
};
```

The reason for a `resultTransformer`, is to convert API responses that do not conform to `StoreState<T>`. Look at the API in our example, that is, [regres.in](https://reqres.in/api). `regres.in` API returns its response as:

```ts
type IngressType = {
	page: number;
	per_page: number;
	total: number;
	total_pages: numbers;
	data: unknow;
};
```

However, `useStore` cannot store data like this, hence, the need to implement a result transformer to convert as below:

```ts
export const resultTransformer = <User>(raw: IngressType): StoreResult<User> => {
	// raw is what comes from regres.in
	const { page, per_page: limit, total: recordCount, total_pages: pages, data } = raw;
	// return what conforms to StoreState
	return { page, limit, recordCount, pages, data };
};
```

> Note: You can register a global resultTransformer, by using the `useGlobalResultTransformer` hook.

> You can equally register a global queryTransformer, by using the `useGlobalQueryTransformer` hook.

`useStore` exposes `result`, which is a state object comprising of:

- `loading`: A `boolean` indicative of on-going network request or not.
- `error`: A `string` that is non-empty whenever `store` request resolves with some error.
- `data`: An object of type `T[]` representing the data from API when store request resolves with no `error`.

```ts
import { useStore } from 'svesta';

const {
	sync,
	result: { loading, data, error }
} = useStore('users');
$effect(() => {
	sync();
});
```

```js
<header>Users</header>
{#if loading}
	<p>Loading users...</p>
{/if}
{#if !!error}
	<p>Error:{error}</p>
{/if}
{#if data }
	{#each users as user}
		<p>Name: {user.first_name} {user.last_name}</p>
	{/each}
{/if}
```

`useStore` exposes the following methods:

- `.sync`: This synchronizes the store by fetching the first page from the resource. This could also be used to pre-populate the store by passing data. This is typically a `GET` scoped to the resource only. When this executes, it populates the store and notifies all views depending on the store for appropriate view updates.
  > This is asynchronous, therefore, if you need the population before something else, you must `await` its call.

```ts
import { useStore } from 'svesta';
import type Account from '...';

const accounts = useStore<Account>('accounts',...);
// force sync
accounts.sync();
// or with initial data
// initData is of type StoreState<Account>
accounts.sync(initData)
```

- `.next`: This synchronizes the store by fetching the `next` page from the resource depending. This is typically a `GET` scoped to the resource only. When this executes, it populates the store and notifies all views depending on the store for appropriate view updates.

  > This is asynchronous, therefore, if you need the population before something else, you must `await` its call. Important to note also is that previous store data are replaced by the new result.

- `.prev`: This synchronizes the store by fetching the `previous` page from the resource depending. On page 1 it does nothing. This is typically a `GET` scoped to the resource only. When this executes, it populates the store and notifies all views depending on the store for appropriate view updates.

  > This is asynchronous, therefore, if you need the population before something else, you must `await` its call. Important to note also is that previous store data are replaced by the new result.

- `.more`: This synchronizes the store by fetching `more` pages from the resource but rather than replace the store data like in the case of `.next` or `.prev`, it appends result to the existing store data, useful in endless loading. This is typically a `GET` scoped to the resource only. When this executes, it populates the store and notifies all views depending on the store for appropriate view updates.

  > This is asynchronous, therefore, if you need the population before something else, you must `await` its call. Important to note also is that the new result is added/appended to the previous store data not replaced.

```ts
import { useStore, Resource, type StoreResult } from 'svesta';
import type Account from '...';

const accounts = useStore<Account>('accounts',...);
const onNext = () => accounts.next();
const onPrev = () => accounts.prev();
const onMore = () => accounts.more();
```

Using `Resource`(we'll explain next), we can have the following:

<!-- prettier-ignore -->
```svelte
{#snippet resolve({ loading, data, error, page, pages }: StoreResult<Account>)}
	{#if data}
		<AccountList users={data} />
		<div class="buttons">
			<button onclick={onPrev} disabled={page === 1}>Previous page</button>
			<button onclick={onNext} disabled={page === pages}>Next page</button>
			<button onclick={onMore} disabled={page === pages}>More (append to view)...</button>
		</div>
	{/if}
	{#if loading}
		<p class="spinner">Fetching data...</p>
	{/if}
	{#if error}
		<p class="danger">Error: {error}</p>
	{/if}
{/snippet}

<Resource store={accounts} {resolve} />
```

- `.pageTo`: This synchronizes the store by fetching the page number passed. Pages below 1, or past the last page, are ignored. This is typically a `GET` scoped to the resource only. When this executes, it populates the store and notifies all views depending on the store for appropriate view updates.

  > This is asynchronous, therefore, if you need the population before something else, you must `await` its call. Important to note also is that previous store data are replaced by the new result.

- `.save`: This does a scoped `POST` or `PUT` based on resource. For new data, i.e, data without `id`, it does `POST` otherwise, it does a `PUT`. It returns a `Promise<TransportResponse<T>>`.

  The store changes only when the response has no `error` and has `data`. That `data` is the saved record: after a `POST` it is added to the store, marked `isNew: true` (unless a record with its `id` is already there); after a `PUT` its fields are merged into the record with its `id`. Views depending on the store then update. `message` (`"… was successfully created."` or `"… was successfully updated."`) is set for such a response. Any other response leaves the store as it was and is returned as it came:

  | Response                                   | Store     | Returned                              |
  | ------------------------------------------ | --------- | ------------------------------------- |
  | 2xx with `{ "data": record }`              | updated   | `{ data: record, status, message }`   |
  | 2xx without `data`, e.g. `204 No Content`  | unchanged | `{ status }`: no `data`, no `message` |
  | error status, offline, or the fetch failed | unchanged | `{ error, status }`                   |

  So reply to a save with the saved record under `data` for the store to show it. The store must also hold a list already, from `.sync()` or `initData`: a store that has never synced is not changed by a save, though the save still goes to the server and its response comes back as above.

  > This is asynchronous, therefore, if you need the saving before something else, you must `await` its call.

```ts
import { useStore } from 'svesta';
import type Account from '...';

const accounts = useStore<Account>('accounts',...);
// Fire and forget
accounts.save({accountName:'Account Name', accountNo:1234});

// Fire and inspect
const { error, message, data, status } = await accounts.save({accountName:'Account Name', accountNo:1234});
// Do something with fields

```

- `.destroy`: This does a scoped `DELETE` based on resource. It expects a `WithID` type that must contain the `id`. It returns a `Promise<TransportResponse<T>>`. As with `.save`, the store changes only when the response has no `error` and has `data`: the record with that `data`'s `id` is removed from the store (once it has synced), views update, and `message` is set. A response without `data` (such as `204 No Content`) or with an `error` leaves the store as it was, and comes back as `{ status }` or `{ error, status }`.
  > This is asynchronous, therefore, if you need the saving before something else, you must `await` its call.

```ts
import { useStore } from 'svesta';
import type Account from '...';

const accounts = useStore<Account>('accounts',...);
// Fire and forget
accounts.destroy({id:12345678});

// Fire and inspect
const {
	error,
	message,
	data,
	status
	} = await accounts.destroy({id:12345678});
// Do something with fields

```

- `.search`: This does a scoped `GET` based on resource but appends a `&search=<searchTerm>` to the endpoint. It expects a `searchTerm`, a string. It waits 500ms after the last call before requesting, so calling it on every keystroke sends one request with the latest term. If an older request finishes after a newer one, its result is ignored. When this executes, it updates the store and notifies all views depending on the store for appropriate view updates. It returns `void`.

```ts
import { useStore } from 'svesta';
import type Account from '...';

const accounts = useStore<Account>('accounts',...);
// Fire and forget
// Seach can be added and customized via `queryTransformer`
accounts.search('google');
```

- `.get`: This does a scoped `GET` based on resource but appends the passed `path` to resource `url`. When this executes, it does not updates the store. It returns a `Promise<TransportResponse<T>>`.

```ts

import { useStore } from 'svesta';
import type Account from '...';

const accounts = useStore<Account>('accounts',...);
$effect(async () => {
    // The following will make a GET request to `/accounts/checking`
    // path using the passed params
    const { data, error} = await accounts.get('/checking',{...});
})
```

- `.post`: This does a scoped `POST` based on resource but appends the passed `path` to resource `url`. When this executes, it does not updates the store. It returns a `Promise<TransportResponse<T>>`.

```ts
import { useStore } from 'svesta';
import type Account from '...';

const accounts = useStore<Account>('accounts',...);
$effect(async () => {
    // The following will make a request to POST `/accounts/checking`
    // path using the passed params
    const { data, error} = await accounts.post('/checking',{...});
})
```

- `.find`: This does searches the store to locate the first item that match the search `value`, using the passed `key` or `undefined` when there are no match. `HTTP` request could be involved, especially if store was not `sync`ed yet. It returns a `Promise<T | undefined>`.
  > This is asynchronous, therefore, you must `await` its call.

```ts
import { useStore } from 'svesta';
import type Account from '...';

const accounts = useStore<Account>('accounts',...);
// Seach for `12345` on the `accountId` field
const targetAccount = await accounts.find(key:'accountId', value:12345);
// Check and use targetAccount
```

- `.filter`: This does filtering based on passed `query` param of type `Partial<T>`. `HTTP` request is involved. It returns a `void`. When this executes, it updates the store and notifies all views depending on the store for appropriate view updates. The filter stays in place for `.next`, `.prev`, `.more` and `.pageTo` until you call `.filter` again; call `.filter({})` to clear it. Like `.search`, it starts again from page 1 and replaces the list, even after `.more`.

```ts
import { useStore } from 'svesta';
import type Account from '...';

const accounts = useStore<Account>('accounts',...);
// Filters for  `accountName` that equals 'Steve Samson'
 accounts.filter({accountName:'Steve Samson'});
```

- `.on`: This does allows the registering of event listeners on stores so we can react to those events should they fire. Possible events are `refresh`, `create`, `destroy`, `update`. It returns a function that removes the listener. With `realTime`, a `create` from the server is added to the store only when the record matches the store's `params`; paging and ordering keys (`limit`, `offset`, `page`, `orderBy`, `orderDirection`, `search`, `includes`) are not compared.

```ts
import { type EventHandler, useStore } from 'svesta';
import type Account from '...';

const accounts = useStore<Account>('accounts',...);
const onAccountUpdate:EventHandler = (account:Account) =>{
    console.log(`${account} was updated!`);
};

// onAccountUpdate will be called when update
// happens on any account in the store
const stop = accounts.on('update',onAccountUpdate);

// Later, e.g. when the component is destroyed
stop();
```

The following methods of store do not make network requests when used but they propagate changes to the view. They are added for the purpose of prototyping without persistence. These methods are:

- `.debug`: This logs store info to the console. Useful during dev.
- `.add`: Add items to store
- `.remove`: Removes specific item from store
- `.patch`: Updates specific item in store

```ts

import { type EventHandler, useStore } from 'svesta';
import type Account from '...';

const accounts = useStore<Account>('accounts',...);
// id is required
const account = {accountName:'Account Name', accountNo:2345566, id:new Date().getTime()};
accounts.add(account);
accounts.patch({...account, accountName:'Updated Account Name'});
accounts.remove(account);

```

#### S3 uploads: `.s3`

`.s3` uploads a form's files straight from the browser to S3 (or any S3-compatible store), through presigned URLs your server makes, then saves the record through the store. It takes [microform](https://steveesamson.github.io/microform)'s `files` as they come to a submit handler, so it fits microform and microkit forms, editors included.

Set where your upload routes are, for every store on a transport or for one store:

```ts
Transport.configure({ BASE_URL: 'https://api.example.com', s3: '/uploads' });

// This store's own routes; its options are merged over the transport's.
const posts = useStore<Post>('posts', { s3: '/media' });
```

`s3` is the path of your routes under `BASE_URL`, or an `S3Options`:

| Option             | Default                            | What it does                                                                         |
| ------------------ | ---------------------------------- | ------------------------------------------------------------------------------------ |
| `endpoint`         | required                           | Where the routes are, under `BASE_URL`.                                              |
| `fileConcurrency`  | `3`                                | Files uploaded at once.                                                              |
| `partConcurrency`  | `4`                                | Parts of one large file uploaded at once.                                            |
| `maxRetries`       | `3`                                | Retries per request or part, for network errors, 5xx, 408 and 429.                   |
| `retryBaseDelayMs` | `500`                              | The first retry waits about this long; each next one twice as long.                  |
| `validate`         | none                               | `(file, { fileName, contentType }) => reason?`: turns a file away before it is sent. |
| `resolveUrl`       | the server's `publicUrl`, else key | `(key, publicUrl) => url`: the URL put in place of the file's `blob:` URL.           |

Then, in the submit handler:

```ts
import { useStore } from 'svesta';
import type { FormSubmitData } from '@steveesamson/microform';

const posts = useStore<Post>('posts');

const onsubmit = async ({ data, files }: FormSubmitData) => {
	const { data: saved, error } = await posts
		// Upload files.pendings; every blob: URL in data becomes its uploaded URL.
		.s3(files, data)
		// Save through the store: the swapped data, or what you map it to.
		.save((d) => ({
			id: d.id,
			title: d.title,
			html: d.article,
			json: d.article_json,
			media: d.media
		}))
		// Once saved: delete files.removed and free the blob: previews (files.clear()).
		.cleanup();
	if (error) console.error(error);
};
```

- **Nothing runs until the chain is awaited** (or `.then` is called), and it runs once. Add `.save` and `.cleanup` before awaiting it.
- `.s3(files, data)` awaited on its own uploads and resolves with `{ data, status }`, `data` swapped, saving nothing. `.save()` with no argument saves the swapped data as it is.
- **Swapping.** Every `blob:` URL is replaced wherever it is in `data`: strings (an editor's HTML), its JSON delta, nested objects and arrays. Items of a top-level `media` list whose file went up also become `{ type: 'url', uploaded: true }`, without `file`, so a later edit knows they are yours to delete once removed.
- **Results** are a `TransportResponse`, the save's response once saved. Nothing throws:
  - files failed to upload: `{ error, status, failures }`, and nothing is saved. The files that went up are kept, so running the chain again sends only the ones that failed.
  - aborted through `signal`: `{ error: 'Upload aborted', status: 499 }`.
  - the save failed: its response; nothing is deleted or cleared, so the form still shows its previews.
  - the save went through but deleting `files.removed` did not: the save's response with `cleanupError`.
- With no `files` (or nothing pending), it goes straight to `.save`.
- **What reaches the store.** The store changes at one point only: the final `.save`, which is the store's own `.save` (see above). Every other request of the chain goes elsewhere and never touches the store:

  | Request                                                                                 | Sent with                           | Reaches the store                                           |
  | --------------------------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------- |
  | `/multipart/presign`, `/multipart/signparts`, `/multipart/complete`, `/multipart/abort` | the transport's `.post`             | never: only the upload reads the answers                    |
  | the file and part `PUT`s to the bucket                                                  | `XMLHttpRequest`, not the transport | never                                                       |
  | `.save(…)`                                                                              | the store's `.save`                 | as `.save` does: only a response with `data` and no `error` |
  | `.cleanup()`'s `/multipart/delete`                                                      | the transport's `.post`             | never: a failure only sets `cleanupError`                   |

  Awaited without `.save`, the chain changes nothing in the store: the swapped data is only returned. A failed upload stops the chain before the save, so nothing reaches the store either.

- `.s3(files, data, { signal, onProgress })` takes an `AbortSignal` and a progress callback, called with `{ loadedBytes, totalBytes, percent, completedFiles, totalFiles }`.
- It runs in the browser only; on the server it answers with an error.

Small files go up in one `PUT`. Large ones, as your server decides, go up as a multipart upload: each part is signed just before it goes, several at once, with retries, and a failed multipart upload is aborted.

Your server provides these routes under the endpoint. Each is a `POST` with a JSON body, made through the transport, so it gets its headers and `beforeSend` (your auth). The `PUT`s to the bucket get only the headers your server signed.

| Route                  | Body                                               | Answer                                                                                                                                  |
| ---------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `/multipart/presign`   | `{ fileName, contentType, size }`                  | `{ strategy: 'single', key, url, headers?, publicUrl? }` or `{ strategy: 'multipart', key, uploadId, partSize, partCount, publicUrl? }` |
| `/multipart/signparts` | `{ key, uploadId, partNumbers }`                   | `{ urls: [{ partNumber, url }] }`                                                                                                       |
| `/multipart/complete`  | `{ key, uploadId, parts: [{ partNumber, etag }] }` | `{ key, publicUrl? }`                                                                                                                   |
| `/multipart/abort`     | `{ key, uploadId }`                                | anything, e.g. `204`                                                                                                                    |
| `/multipart/delete`    | `{ urls }`                                         | anything, e.g. `204`. Check each URL is one of yours before deleting.                                                                   |

An error answer is a non-2xx status, with a JSON body such as `{ "error": { "code": "FILE_TOO_LARGE", "message": "…" } }` for the message.

The bucket's CORS config must allow `PUT` from your site and expose the `ETag` header (`"ExposeHeaders": ["ETag"]`): multipart uploads need each part's ETag.

`UploadError`, `UploadBatchError`, `swapBlobUrls` and `isBlobUrl` are exported too, for handling errors and swapping URLs yourself.

### 4. Resource

As mentioned earlier, `Resource`, is a `svelte` component, which helps manage the network requests while using `store` to manage REST resources. `Resource` also handles resolution of promises and notify of `result` during an on-going network request, `errors` on events of HTTP `errors` or `data` availability on success.

`Resource` accepts 2 props:

- `store`: A type of `Store<T>`, which by all means is an instance of `useStore`. This prop is required.
- `resolve`: A `svelte runes snippet` of type `Snippet<[StoreResult<T>]>` that get called when `Resource` resolves the `store` passed to it. It is responsible for rendering the data from `store` when store resolves. This prop is required.

See example in demo app.

`Resource` is just a `svelte` component used as below:

```ts
// svelte file
<script>
import { useStore, type StoreResult } from 'svesta';
import type Account from '...';

const accounts = useStore<Account>('some');

</script>

```

<!-- prettier-ignore -->
```svelte
{#snippet resolve({ data, loading, error, page, pages }: StoreResult<Account>)}
	<AccountList users={data} />

	{#if loading}
		<p>Loading data...</p>
	{/if}

	{#if data}
		<div class="buttons">
			<button onclick={accounts.prev} disabled={page === 1}>Previous page</button>
			<button onclick={accounts.next} disabled={page === pages}>Next page</button>
			<button onclick={accounts.more} disabled={page === pages}>More (append to view)...</button>
		</div>
	{/if}
	{#if error}
		<h4>Oh, error?</h4>
		<p>{error}</p>
	{/if}
{/snippet}

<Resource store={accounts} {resolve} />
```

### 5. useEvents

`useEvents`: This allows components exchange informations in a reliable manner, using events rather than passing props. For instance, see the following:

```ts
 import {type UseEvent, useEvents } from "svesta";
 // Here loading is the scope of the created event
 const loadEvent: UseEvent<boolean> = useEvents<boolean>('loading', false);
 ...
 ...
 function start(){
	loadEvent.value = true;
 }
 function done(){
	loadEvent.value = false;
 }

```

In another component, we can track and use the created `loadEvent` like so:

```ts
<script>
 import {type UseEvent, useEvents } from "svesta";
 // Here loading is the scope of the created event
 const loader: UseEvent<boolean> = useEvents<boolean>('loading', false);
</script>
```

```html
{#if loader.value}
<p>Loading...</p>
{/if}
```

### 6. network

`network` allows the determination of network states. It exposed a `status` attribute that helps you do that. For instance, when `network.status.online` is `true => online` and `false => offline`. This can be used both in view and non-view components. For instance, the `Offline` component was build by using `network`.

### 7. Offline

This is a `svelte` component, which displays its `children` when `network.status.online` is `false`. It helps in monitoring network activities in view components. The usage as as shown below:

```ts
import { Offline } from 'svesta';
```

```html
<Offline>
	<p>Content to show when offline.</p>
</Offline>
```
