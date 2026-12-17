// @vitest-environment node
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { compareApis } from './api-compat.mjs';

const root = path.resolve('.release-tmp/api-compat-test');
let fixture = 0;

/** Writes two index.d.ts files and compares them. */
const compare = async (oldDts: string, newDts: string) => {
	const dir = path.join(root, String(fixture++));
	await mkdir(path.join(dir, 'old'), { recursive: true });
	await mkdir(path.join(dir, 'new'), { recursive: true });
	await writeFile(path.join(dir, 'old/index.d.ts'), oldDts);
	await writeFile(path.join(dir, 'new/index.d.ts'), newDts);
	return compareApis({
		oldEntry: path.join(dir, 'old/index.d.ts'),
		newEntry: path.join(dir, 'new/index.d.ts'),
		workDir: dir
	});
};

afterAll(() => rm(root, { recursive: true, force: true }));

describe('compareApis', () => {
	it('finds nothing when the API is the same', async () => {
		const dts = 'export declare const get: (url: string) => Promise<string>;\n';
		const diff = await compare(dts, dts);
		expect(diff).toEqual({ removed: [], added: [], incompatible: [], imprecise: [] });
	});

	it('reports removed and added exports', async () => {
		const diff = await compare(
			'export declare const a: number;\nexport declare const b: number;\n',
			'export declare const a: number;\nexport declare const c: number;\n'
		);
		expect(diff.removed).toEqual(['b']);
		expect(diff.added).toEqual(['c']);
	});

	it('flags a function that no longer accepts what callers pass', async () => {
		const diff = await compare(
			'export declare const find: (id: string | number) => void;\n',
			'export declare const find: (id: number) => void;\n'
		);
		expect(diff.incompatible).toMatchObject([{ name: 'find', check: 'value' }]);
	});

	it('allows a function that accepts more or adds an optional parameter', async () => {
		const diff = await compare(
			'export declare const find: (id: number) => void;\n',
			'export declare const find: (id: string | number, key?: string) => void;\n'
		);
		expect(diff.incompatible).toEqual([]);
	});

	it('flags a new required field on a type users build', async () => {
		const diff = await compare(
			'export type Config = { url: string };\n',
			'export type Config = { url: string; retries: number };\n'
		);
		expect(diff.incompatible).toMatchObject([{ name: 'Config', check: 'input' }]);
	});

	it('flags a method whose return type changed, for code that implements it', async () => {
		const diff = await compare(
			'export interface Store { on: (event: string) => void }\n',
			'export interface Store { on: (event: string) => () => void }\n'
		);
		expect(diff.incompatible).toMatchObject([{ name: 'Store', check: 'input' }]);
	});

	it('compares generic types using their constraints', async () => {
		const base =
			'export type WithID = { id?: number };\nexport interface Store<T extends WithID> { data: T[] }\n';
		const same = await compare(base, base);
		const changed = await compare(
			base,
			'export type WithID = { id?: number };\nexport interface Store<T extends WithID> { data: T }\n'
		);
		expect(same.incompatible).toEqual([]);
		expect(changed.incompatible.map((i) => `${i.name}:${i.check}`)).toEqual([
			'Store:output',
			'Store:input'
		]);
	});
});

describe('compareApis messages', () => {
	it('leaves file paths out of the messages', async () => {
		const diff = await compare(
			'export type Item = { id: number };\nexport declare const get: () => Item;\n',
			'export type Item = { id: string };\nexport declare const get: () => Item;\n'
		);
		expect(diff.incompatible.length).toBeGreaterThan(0);
		for (const { message } of diff.incompatible) expect(message).not.toContain('import(');
	});
});
