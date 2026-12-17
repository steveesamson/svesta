// Compares the public types of two builds of the package (their dist/index.d.ts).
//
// For every export of the old build:
// - missing from the new build           -> removed
// - a value (function, const, component) -> the new one must be usable wherever
//   the old one was: `typeof New.x` assignable to `typeof Old.x`
// - a type (interface, type alias)       -> checked both ways, because users both
//   receive values of it from the library ("output": New assignable to Old) and
//   build values of it to pass in ("input": Old assignable to New)
// Exports only in the new build are reported as added.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';

const OLD = 'svesta-compat-old';
const NEW = 'svesta-compat-new';

/**
 * @param {Record<string, string[]>} paths
 * @param {string} baseUrl
 * @returns {ts.CompilerOptions}
 */
const compilerOptions = (paths, baseUrl) => ({
	strict: true,
	noEmit: true,
	skipLibCheck: true,
	target: ts.ScriptTarget.ES2022,
	module: ts.ModuleKind.ESNext,
	moduleResolution: ts.ModuleResolutionKind.Bundler,
	lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
	types: [],
	baseUrl,
	paths
});

/**
 * @typedef {{ name: string, value: boolean, type: boolean, typeParams: (string | null)[] }} ExportInfo
 */

/**
 * Exports of a declaration entry file.
 * @param {ts.Program} program
 * @param {string} file
 * @returns {Map<string, ExportInfo>}
 */
const listExports = (program, file) => {
	const checker = program.getTypeChecker();
	const source = program.getSourceFile(file);
	if (!source) throw new Error(`Cannot read ${file}`);
	const moduleSymbol = checker.getSymbolAtLocation(source);
	if (!moduleSymbol) throw new Error(`${file} is not a module`);

	/** @type {Map<string, ExportInfo>} */
	const result = new Map();
	for (const exported of checker.getExportsOfModule(moduleSymbol)) {
		const symbol =
			exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
		const declaration = symbol.declarations?.find(
			(d) =>
				ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d) || ts.isClassDeclaration(d)
		);
		const typeParams =
			declaration && 'typeParameters' in declaration && declaration.typeParameters
				? declaration.typeParameters.map((p) => (p.constraint ? p.constraint.getText() : null))
				: [];
		result.set(exported.name, {
			name: exported.name,
			value: Boolean(symbol.flags & ts.SymbolFlags.Value),
			type: Boolean(symbol.flags & (ts.SymbolFlags.Type & ~ts.SymbolFlags.Value)),
			typeParams
		});
	}
	return result;
};

/**
 * Type arguments that satisfy an export's type parameters: each one's own
 * constraint when it names an export (e.g. `T extends WithID` -> `Old.WithID`),
 * `unknown` when it has none, `any` otherwise (less precise; reported).
 * @param {(string | null)[]} constraints
 * @param {Map<string, ExportInfo>} exports
 * @param {string} ns
 */
const typeArgs = (constraints, exports, ns) => {
	let precise = true;
	const args = constraints.map((constraint) => {
		if (constraint === null) return 'unknown';
		if (/^[A-Za-z_$][\w$]*$/.test(constraint) && exports.has(constraint)) {
			return `${ns}.${constraint}`;
		}
		precise = false;
		return 'any';
	});
	return { text: args.length ? `<${args.join(', ')}>` : '', precise };
};

/**
 * @typedef {{ name: string, check: 'value' | 'output' | 'input' | 'compare', message: string }} Incompatibility
 * @typedef {{ removed: string[], added: string[], incompatible: Incompatibility[], imprecise: string[] }} ApiDiff
 */

/**
 * Compares the public API of two builds.
 * @param {{ oldEntry: string, newEntry: string, workDir: string }} options
 *   oldEntry/newEntry: paths to each build's index.d.ts. workDir: a folder
 *   inside the repo (so `svelte` and other types resolve) for the check file.
 * @returns {Promise<ApiDiff>}
 */
export const compareApis = async ({ oldEntry, newEntry, workDir }) => {
	const oldFile = path.resolve(oldEntry);
	const newFile = path.resolve(newEntry);
	await mkdir(workDir, { recursive: true });
	const paths = { [OLD]: [oldFile], [NEW]: [newFile] };

	const listing = ts.createProgram([oldFile, newFile], compilerOptions(paths, workDir));
	const oldExports = listExports(listing, oldFile);
	const newExports = listExports(listing, newFile);

	/** @type {ApiDiff} */
	const diff = { removed: [], added: [], incompatible: [], imprecise: [] };
	for (const name of newExports.keys()) {
		if (!oldExports.has(name)) diff.added.push(name);
	}

	const lines = [`import type * as Old from '${OLD}';`, `import type * as New from '${NEW}';`];
	/** @type {Map<number, { name: string, check: Incompatibility['check'] }>} */
	const lineChecks = new Map();
	/**
	 * @param {string} text
	 * @param {string} name
	 * @param {Incompatibility['check']} check
	 */
	const add = (text, name, check) => {
		lineChecks.set(lines.length, { name, check });
		lines.push(text);
	};

	let n = 0;
	for (const [name, info] of oldExports) {
		const current = newExports.get(name);
		if (!current) {
			diff.removed.push(name);
			continue;
		}
		const id = n++;
		if (info.value && current.value) {
			add(`declare const v${id}: typeof New.${name};`, name, 'compare');
			add(`export const cv${id}: typeof Old.${name} = v${id};`, name, 'value');
		} else if (info.value !== current.value) {
			diff.incompatible.push({
				name,
				check: 'value',
				message: info.value ? 'no longer a value' : 'is now a value'
			});
		}
		if (info.type) {
			if (!current.type || info.typeParams.length !== current.typeParams.length) {
				diff.incompatible.push({
					name,
					check: 'compare',
					message: !current.type
						? 'no longer a type'
						: `type parameters changed from ${info.typeParams.length} to ${current.typeParams.length}`
				});
				continue;
			}
			const oldArgs = typeArgs(info.typeParams, oldExports, 'Old');
			const newArgs = typeArgs(current.typeParams, newExports, 'New');
			if (!oldArgs.precise || !newArgs.precise) diff.imprecise.push(name);
			const oldType = `Old.${name}${oldArgs.text}`;
			const newType = `New.${name}${newArgs.text}`;
			add(`declare const tn${id}: ${newType};`, name, 'compare');
			add(`export const co${id}: ${oldType} = tn${id};`, name, 'output');
			add(`declare const to${id}: ${oldType};`, name, 'compare');
			add(`export const ci${id}: ${newType} = to${id};`, name, 'input');
		}
	}

	const checkFile = path.join(path.resolve(workDir), 'api-compat-check.ts');
	await writeFile(checkFile, lines.join('\n') + '\n');
	const program = ts.createProgram([checkFile], compilerOptions(paths, workDir));
	const source = program.getSourceFile(checkFile);
	if (!source) throw new Error('Cannot read the generated check file');

	const seen = new Set();
	for (const diagnostic of ts.getPreEmitDiagnostics(program, source)) {
		if (diagnostic.start === undefined) continue;
		const { line } = source.getLineAndCharacterOfPosition(diagnostic.start);
		const found = lineChecks.get(line);
		const message = ts
			.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
			.split('\n')[0]
			// import("/abs/path/types/index").Store -> Store
			.replace(/import\("[^"]*"\)\./g, '');
		if (!found) {
			throw new Error(`Unexpected error in the generated check (line ${line + 1}): ${message}`);
		}
		const key = `${found.name}:${found.check}`;
		if (seen.has(key)) continue;
		seen.add(key);
		diff.incompatible.push({ ...found, message });
	}
	return diff;
};
