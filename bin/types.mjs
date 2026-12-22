/**
 *
 *	@Project: @cldmv/configs
 *	@Filename: bin/types.mjs
 *	@Date: 2026-11-30T00:43:38-08:00 (1796028218)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-21T19:36:54-08:00 (1797910614)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

/**
 * @fileoverview `cldmv-configs types build|check`: carve a repository's generated type declarations into a separate
 * `<root name>-types` package under `dist-packages/`, write the re-export stubs the runtime package ships under `types/stub/`, and
 * check that a consumer resolves and type-checks through both. It only builds and checks: it never publishes, never touches the
 * network and never edits the root package.json. TypeScript and fix-headers run as the repository's own installed tools. Plain ESM,
 * Node built-ins only.
 *
 * Exit codes: 0 ok, 1 problems found, 2 usage or I/O error.
 */
import { spawnSync } from "node:child_process";
import {
	copyFileSync,
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync
} from "node:fs";
import { builtinModules } from "node:module";
import os from "node:os";
import path from "node:path";

/** Raised for bad usage or an unreadable file; the CLI exits 2. */
class TypesUsageError extends Error {}

/**
 * @typedef {{ area: string, name: string, level: string, message: string }} Result
 * @typedef {{ location: string, subpath: string, conditions: string[], target: string }} Leaf
 *   A `types` target: where it sits in package.json, the export subpath ("." for the top-level `types` field or an `imports` key),
 *   the condition keys leading to it, and the target path as written.
 * @typedef {{ source?: string, includeMaps?: boolean, exclude?: string[], tsc?: { enabled?: boolean, reason?: string } }} CarveConfig
 */

const STUB_DIR = "types/stub";
const STUB_PREFIX = `./${STUB_DIR}/`;
const CONFIG_FILE = ".configs/types-package.json";
const HEADERS_CONFIG = ".configs/fix-headers.json";
const DECLARATION = /\.d\.[mc]?ts$/;
const DECLARATION_MAP = /\.d\.[mc]?ts\.map$/;
const SOURCE_MAP_COMMENT = /^\/\/# sourceMappingURL=.*(?:\r?\n|$)/gm;
const CONFIG_KEYS = new Set(["source", "includeMaps", "exclude", "tsc"]);
const DEFAULT_SOURCES = ["types/src", "types/core", "types"];

const HELP = {
	main: `Usage: cldmv-configs types <build|check> [options]

Carves the repository's generated declarations into the <root name>-types package and checks it. It never publishes.

Commands:
  build    Write the stubs to types/stub/ and the carved package to dist-packages/<pkg>-types/
  check    Check that the stubs and the carved package resolve, then type-check a consumer with tsc

Run "cldmv-configs types build --help" or "cldmv-configs types check --help" for the options.
Exit codes: 0 ok, 1 problems found, 2 usage or I/O error.`,
	build: `Usage: cldmv-configs types build [--root <dir>] [--no-headers] [--json]

Reads the root package.json (every published \`types\` target in exports, imports and the top-level types field, skipping the
<pkg>-dev condition), packaging/<pkg>-types/package.json (required) and .configs/types-package.json (optional), then:
  - empties and rewrites types/stub/: one stub per published types target, re-exporting the same subpath from <pkg>-types
  - empties and rewrites dist-packages/<pkg>-types/: the declarations from \`source\`, package.json, README.md and LICENSE
  - runs the repository's own fix-headers over dist-packages/<pkg>-types/
The root package.json is never written: its published types conditions must already point at ./types/stub/...

Options:
  --root <dir>   Repository to build (default: the current directory)
  --no-headers   Do not run fix-headers on the carved package
  --json         Print a machine-readable summary`,
	check: `Usage: cldmv-configs types check [--root <dir>] [--no-tsc --reason "<text>"] [--json]

Checks, without writing anything in the repository:
  - every published types target points at an existing stub under types/stub/
  - every stub re-exports a subpath the carved package exports, and that subpath's files exist
  - every #... import and every relative import in the carved declarations resolves inside the carved package
  - a generated consumer importing every typed subpath type-checks with the repository's own typescript: nodenext and bundler,
    both with @types/node when installed, except that a package with a browser condition runs bundler with that condition and
    without @types/node
Run "cldmv-configs types build" first.

Options:
  --root <dir>      Repository to check (default: the current directory)
  --no-tsc          Skip the tsc consumer check; needs --reason
  --reason <text>   Why the tsc check is skipped; printed on every run
  --json            Print a machine-readable summary

The tsc check can also be turned off in .configs/types-package.json with { "tsc": { "enabled": false, "reason": "..." } }.`
};

const VALUE_OPTIONS = new Set(["--root", "--reason"]);
const ALLOWED = { build: new Set(["--json", "--help", "--no-headers"]), check: new Set(["--json", "--help", "--no-tsc"]) };

/**
 * Splits the arguments after `types` into a subcommand, boolean flags and `--name value` options.
 * @param {string[]} argv - Arguments after `types`.
 * @returns {{ command: string | undefined, flags: Set<string>, values: Record<string, string> }} The parsed command line.
 */
function parseArgs(argv) {
	const flags = new Set();
	/** @type {Record<string, string>} */
	const values = {};
	let command;
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		const eq = arg.startsWith("--") ? arg.indexOf("=") : -1;
		const name = eq === -1 ? arg : arg.slice(0, eq);
		const inline = eq === -1 ? undefined : arg.slice(eq + 1);
		if (VALUE_OPTIONS.has(name)) {
			const value = inline ?? argv[(index += 1)];
			if (value === undefined || (name !== "--reason" && value.startsWith("-"))) throw new TypesUsageError(`${name} needs a value`);
			values[name] = value;
		} else if (arg.startsWith("-")) flags.add(arg === "-h" ? "--help" : arg);
		else if (command === undefined) command = arg;
		else throw new TypesUsageError(`unexpected argument "${arg}"`);
	}
	return { command, flags, values };
}

/**
 * Converts a path to forward slashes.
 * @param {string} value - A path.
 * @returns {string} The path with `/` separators.
 */
const posix = (value) => value.split(path.sep).join("/");

/**
 * Normalizes a package.json target or a config path to a repository-relative path without a leading `./` or trailing slash.
 * @param {string} value - The path as written.
 * @returns {string} The normalized path.
 */
const clean = (value) => path.posix.normalize(value.replace(/\\/g, "/")).replace(/^\.\//, "").replace(/\/+$/, "");

/**
 * Whether a relative path lies inside a folder (or is the folder).
 * @param {string} file - Repository-relative path.
 * @param {string} dir - Repository-relative folder ("." for the root).
 * @returns {boolean} True when inside.
 */
const within = (file, dir) => dir === "." || file === dir || file.startsWith(`${dir}/`);

/**
 * Reads a JSON file.
 * @param {string} file - Absolute path.
 * @param {string} label - Name used in messages.
 * @returns {any} The parsed value, or undefined when the file does not exist.
 */
function readJson(file, label) {
	if (!existsSync(file)) return undefined;
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		throw new TypesUsageError(`${label} is not valid JSON: ${/** @type {Error} */ (error).message}`);
	}
}

/**
 * Whether a condition key is a `<pkg>-dev` condition, which points into the repository rather than the published tree.
 * @param {string} key - A condition key.
 * @returns {boolean} True for a dev condition.
 */
const isDevCondition = (key) => key.endsWith("-dev");

/**
 * Formats a package.json location such as `exports["./rng"].browser.types`.
 * @param {string} field - The top-level field.
 * @param {string | null} key - The subpath or import key, if any.
 * @param {string[]} conditions - Condition keys.
 * @returns {string} The location.
 */
const locate = (field, key, conditions) =>
	`${field}${key === null ? "" : `[${JSON.stringify(key)}]`}${conditions.map((c) => (/^[A-Za-z_$][\w$]*$/.test(c) ? `.${c}` : `[${JSON.stringify(c)}]`)).join("")}`;

/**
 * Collects every target reached through a `types` condition inside a conditions value, skipping dev conditions.
 * @param {unknown} node - A target string, conditions object, array or null.
 * @param {string[]} conditions - Condition keys so far.
 * @param {boolean} typed - Whether a `types` key has been passed.
 * @param {(conditions: string[], target: string) => void} found - Called for each types target.
 * @param {boolean} [declarations] - Also count a declaration-file target outside a `types` key (used for `imports`).
 * @returns {void}
 */
function walkTypes(node, conditions, typed, found, declarations = false) {
	if (typeof node === "string") {
		if (typed || (declarations && DECLARATION.test(node))) found(conditions, node);
	} else if (Array.isArray(node)) {
		for (const item of node) walkTypes(item, conditions, typed, found, declarations);
	} else if (node && typeof node === "object") {
		for (const [key, value] of Object.entries(node)) {
			if (!isDevCondition(key)) walkTypes(value, [...conditions, key], typed || key === "types", found, declarations);
		}
	}
}

/**
 * Builds the types-only copy of a conditions value: the same nesting, only the branches that lead to a types target, and each target
 * rewritten by `map`.
 * @param {unknown} node - A target string, conditions object, array or null.
 * @param {boolean} typed - Whether a `types` key has been passed.
 * @param {(target: string) => string} map - Rewrites a target.
 * @param {boolean} [declarations] - Also count a declaration-file target outside a `types` key (used for `imports`).
 * @returns {unknown} The mirrored value, or undefined when it holds no types target.
 */
function mirrorTypes(node, typed, map, declarations = false) {
	if (typeof node === "string") return typed || (declarations && DECLARATION.test(node)) ? map(node) : undefined;
	if (Array.isArray(node)) {
		const items = node.map((item) => mirrorTypes(item, typed, map, declarations)).filter((item) => item !== undefined);
		return items.length === 0 ? undefined : items.length === 1 ? items[0] : items;
	}
	if (node && typeof node === "object") {
		/** @type {Record<string, unknown>} */
		const out = {};
		for (const [key, value] of Object.entries(node)) {
			if (isDevCondition(key)) continue;
			const mirrored = mirrorTypes(value, typed || key === "types", map, declarations);
			if (mirrored !== undefined) out[key] = mirrored;
		}
		return Object.keys(out).length === 0 ? undefined : out;
	}
	return undefined;
}

/**
 * The root `exports` as a subpath map: sugar (a string or a conditions object without "." keys) becomes `{ ".": ... }`.
 * @param {unknown} exportsField - package.json `exports`.
 * @returns {Record<string, unknown>} Subpath to conditions value.
 */
function subpathMap(exportsField) {
	if (exportsField === undefined || exportsField === null) return {};
	if (typeof exportsField === "string" || Array.isArray(exportsField)) return { ".": exportsField };
	const keys = Object.keys(/** @type {object} */ (exportsField));
	if (keys.length > 0 && keys.every((key) => !key.startsWith("."))) return { ".": exportsField };
	return /** @type {Record<string, unknown>} */ (exportsField);
}

/**
 * Collects the dev-condition `types` targets in `exports`, used to find where the real declarations live.
 * @param {unknown} node - A conditions value.
 * @param {boolean} dev - Whether a dev condition has been passed.
 * @param {boolean} typed - Whether a `types` key has been passed.
 * @param {string[]} out - Collects targets.
 * @returns {void}
 */
function devTypes(node, dev, typed, out) {
	if (typeof node === "string") {
		if (dev && typed) out.push(node);
	} else if (Array.isArray(node)) for (const item of node) devTypes(item, dev, typed, out);
	else if (node && typeof node === "object") {
		for (const [key, value] of Object.entries(node)) devTypes(value, dev || isDevCondition(key), typed || key === "types", out);
	}
}

/**
 * Turns a glob (`**`, `*`, `?`) into a matcher for forward-slash relative paths.
 * @param {string} glob - The pattern.
 * @returns {RegExp} The matcher.
 */
function globPattern(glob) {
	let out = "";
	const text = clean(glob);
	for (let index = 0; index < text.length; index += 1) {
		const char = text[index];
		if (char === "*" && text[index + 1] === "*") {
			index += 1;
			if (text[index + 1] === "/") {
				index += 1;
				out += "(?:.*/)?";
			} else out += ".*";
		} else if (char === "*") out += "[^/]*";
		else if (char === "?") out += "[^/]";
		else out += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
	}
	return new RegExp(`^${out}$`);
}

/**
 * Lists the files under a folder, recursively.
 * @param {string} dir - Absolute folder.
 * @param {(relative: string) => boolean} [skipDir] - Folders (relative to `dir`) not to enter.
 * @returns {string[]} Forward-slash paths relative to `dir`, sorted.
 */
function listFiles(dir, skipDir = () => false) {
	/** @type {string[]} */
	const out = [];
	const walk = (relative) => {
		for (const entry of readdirSync(path.join(dir, relative), { withFileTypes: true })) {
			const child = relative === "" ? entry.name : `${relative}/${entry.name}`;
			if (entry.isDirectory()) {
				if (entry.name !== "node_modules" && !skipDir(child)) walk(child);
			} else if (entry.isFile()) out.push(child);
		}
	};
	if (existsSync(dir)) walk("");
	return out.sort();
}

/**
 * Removes block comments and whole-line `//` comments, keeping the text's line structure roughly intact.
 * @param {string} text - Declaration text.
 * @returns {string} The text without comments.
 */
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/(?!\/\s*<reference).*$/gm, "");

/**
 * The module specifiers a declaration file references: `from "..."`, `import("...")`, `import "..."`, `require("...")` and
 * `/// <reference path="..." />`.
 * @param {string} text - Declaration text.
 * @returns {string[]} Specifiers in order of appearance, without duplicates.
 */
function specifiersOf(text) {
	const code = stripComments(text);
	const found = new Set();
	for (const match of code.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["']([^"'\n]+)["']/g)) found.add(match[1]);
	for (const match of code.matchAll(/^\s*\/\/\/\s*<reference\s+path\s*=\s*["']([^"']+)["']/gm)) {
		found.add(match[1].startsWith(".") ? match[1] : `./${match[1]}`);
	}
	return [...found];
}

/**
 * Whether a declaration has a default export (`export default` or `as default`).
 * @param {string} text - Declaration text.
 * @returns {boolean} True when it has one.
 */
const hasDefaultExport = (text) => {
	const code = stripComments(text);
	if (/\bexport\s+default\b|\bas\s+default\b/.test(code)) return true;
	// `export { default } from "./x.mjs"`, the shape tsc writes for a re-exported default. `default as name` is not one.
	for (const match of code.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}/g)) {
		if (match[1].split(",").some((item) => /^(?:type\s+)?default$/.test(item.trim()))) return true;
	}
	return false;
};

/**
 * The package a bare specifier names, or null for a Node built-in (those come from @types/node).
 * @param {string} specifier - A bare import specifier.
 * @returns {string | null} The package name.
 */
const packageOf = (specifier) => {
	if (specifier.startsWith("node:") || builtinModules.includes(specifier.split("/")[0])) return null;
	const parts = specifier.split("/");
	return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
};

/**
 * Whether a specifier is bare (a package name, not relative, absolute or `#...`).
 * @param {string} specifier - An import specifier.
 * @returns {boolean} True for a bare specifier.
 */
const isBare = (specifier) => !/^[./#]/.test(specifier) && (specifier.startsWith("node:") || !/^[A-Za-z][\w+.-]*:/.test(specifier));

/**
 * Whether a repository-relative target points outside the repository.
 * @param {string} target - A package.json target.
 * @returns {boolean} True for an absolute path or one that climbs out with `..`.
 */
const outsideRepo = (target) => {
	const value = clean(target);
	return value === ".." || value.startsWith("../") || path.posix.isAbsolute(value) || path.isAbsolute(value);
};

/**
 * The declaration files a relative specifier may resolve to, as TypeScript looks them up.
 * @param {string} base - Absolute path the specifier points at.
 * @returns {string[]} Candidate absolute paths.
 */
function declarationCandidates(base) {
	if (DECLARATION.test(base) || base.endsWith(".json")) return [base];
	const swaps = [
		[/\.mjs$/, ".d.mts"],
		[/\.cjs$/, ".d.cts"],
		[/\.js$/, ".d.ts"],
		[/\.mts$/, ".d.mts"],
		[/\.cts$/, ".d.cts"],
		[/\.ts$/, ".d.ts"]
	];
	for (const [pattern, ext] of swaps) if (/** @type {RegExp} */ (pattern).test(base)) return [base.replace(pattern, ext)];
	return [`${base}.d.ts`, `${base}.d.mts`, `${base}.d.cts`, path.join(base, "index.d.ts"), path.join(base, "index.d.mts")];
}

/**
 * Finds the key of an `imports` map that matches a `#` specifier, exactly or through a `*` pattern.
 * @param {Record<string, unknown>} imports - An `imports` map.
 * @param {string} specifier - The `#...` specifier.
 * @returns {{ key: string, star: string | null } | null} The matching key and what `*` stands for, or null.
 */
function matchImport(imports, specifier) {
	if (Object.hasOwn(imports, specifier)) return { key: specifier, star: null };
	for (const key of Object.keys(imports)) {
		const star = key.indexOf("*");
		if (star === -1) continue;
		const prefix = key.slice(0, star);
		const suffix = key.slice(star + 1);
		if (specifier.startsWith(prefix) && specifier.endsWith(suffix) && specifier.length >= prefix.length + suffix.length) {
			return { key, star: specifier.slice(prefix.length, specifier.length - suffix.length) };
		}
	}
	return null;
}

/**
 * The repository URL as a browsable https link, from `repository` or `homepage`.
 * @param {Record<string, any>} manifest - The root package.json.
 * @returns {string | null} The link, or null.
 */
function githubLink(manifest) {
	const repository = typeof manifest.repository === "string" ? manifest.repository : manifest.repository?.url;
	if (typeof repository === "string") {
		const shorthand = repository.match(/^(?:github:)?([\w.-]+\/[\w.-]+)$/);
		if (shorthand) return `https://github.com/${shorthand[1]}`;
		const url = repository
			.replace(/^git\+/, "")
			.replace(/^git@github\.com:/, "https://github.com/")
			.replace(/^(?:git|ssh):\/\/(?:git@)?/, "https://")
			.replace(/\.git$/, "");
		if (/^https?:\/\//.test(url)) return url;
	}
	if (typeof manifest.homepage === "string" && /^https?:\/\//.test(manifest.homepage)) return manifest.homepage.replace(/#readme$/, "");
	return null;
}

/**
 * The generated README for the types package.
 * @param {string} rootName - The runtime package name.
 * @param {string} typesName - The types package name.
 * @param {Record<string, any>} manifest - The root package.json.
 * @returns {string} Markdown text.
 */
function generatedReadme(rootName, typesName, manifest) {
	const github = githubLink(manifest);
	const links = `[\`${rootName}\`](https://www.npmjs.com/package/${rootName})${github ? ` ([GitHub](${github}))` : ""}`;
	const license = typeof manifest.license === "string" ? ` (${manifest.license})` : "";
	return `# ${typesName}

The TypeScript declarations for ${links}.

## Install

\`\`\`sh
npm install ${rootName}
npm install -D ${typesName}
\`\`\`

The version always matches \`${rootName}\`, and the license is the main package's${license}.
`;
}

/**
 * The optional peer range on the runtime package: `^<major>.0.0`, or `^0.<minor>.0` before 1.0.0.
 * @param {string} version - The root version.
 * @returns {string | null} The range, or null for a version that is not semver.
 */
function peerRange(version) {
	const match = /^(\d+)\.(\d+)\.\d+/.exec(version);
	if (!match) return null;
	return match[1] === "0" ? `^0.${match[2]}.0` : `^${match[1]}.0.0`;
}

/**
 * Validates `.configs/types-package.json`.
 * @param {unknown} data - The parsed file (undefined when absent).
 * @param {Result[]} results - Collects problems.
 * @returns {CarveConfig} The usable settings.
 */
function validateConfig(data, results) {
	if (data === undefined) return {};
	const problem = (message) => results.push({ area: "config", name: CONFIG_FILE, level: "problem", message });
	if (!data || typeof data !== "object" || Array.isArray(data)) {
		problem("must be a JSON object");
		return {};
	}
	/** @type {Record<string, any>} */
	const config = /** @type {Record<string, any>} */ (data);
	/** @type {CarveConfig} */
	const out = {};
	for (const key of Object.keys(config)) if (!CONFIG_KEYS.has(key)) problem(`unknown key "${key}" (known: ${[...CONFIG_KEYS].join(", ")})`);
	if (config.source !== undefined) {
		if (typeof config.source !== "string" || config.source.trim() === "") problem("`source` must be a non-empty string");
		else out.source = config.source;
	}
	if (config.includeMaps !== undefined) {
		if (typeof config.includeMaps !== "boolean") problem("`includeMaps` must be true or false");
		else out.includeMaps = config.includeMaps;
	}
	if (config.exclude !== undefined) {
		if (!Array.isArray(config.exclude) || !config.exclude.every((item) => typeof item === "string"))
			problem("`exclude` must be an array of globs");
		else out.exclude = config.exclude;
	}
	if (config.tsc !== undefined) {
		const tsc = config.tsc;
		if (!tsc || typeof tsc !== "object" || Array.isArray(tsc)) problem("`tsc` must be an object: { enabled, reason }");
		else {
			for (const key of Object.keys(tsc))
				if (key !== "enabled" && key !== "reason") problem(`unknown key "tsc.${key}" (known: enabled, reason)`);
			if (tsc.enabled !== undefined && typeof tsc.enabled !== "boolean") problem("`tsc.enabled` must be true or false");
			if (tsc.reason !== undefined && typeof tsc.reason !== "string") problem("`tsc.reason` must be a string");
			out.tsc = { enabled: tsc.enabled, reason: typeof tsc.reason === "string" ? tsc.reason.trim() : undefined };
		}
	}
	return out;
}

/**
 * Picks the folder that holds the real declarations: the configured `source`, otherwise the first candidate folder (ancestors of
 * the dev-condition and not-yet-stubbed types targets, then types/src, types/core and types) under which every stubbed target exists.
 * @param {string} root - Repository root.
 * @param {CarveConfig} config - Carve settings.
 * @param {string[]} hints - Repository-relative types targets outside types/stub/.
 * @param {string[]} stubbed - Stub-relative paths of the stubbed targets.
 * @returns {{ source: string | null, message?: string }} The source folder (repository-relative), or why none was found.
 */
function pickSource(root, config, hints, stubbed) {
	const isDir = (relative) => existsSync(path.join(root, relative)) && statSync(path.join(root, relative)).isDirectory();
	if (config.source !== undefined) {
		const source = clean(config.source);
		if (source.startsWith("..") || path.isAbsolute(source))
			return { source: null, message: "`source` must be a folder inside the repository" };
		if (within(source, STUB_DIR)) return { source: null, message: "`source` must not be types/stub or inside it" };
		if (!isDir(source))
			return { source: null, message: `\`source\` folder ${source}/ does not exist; run the repository's types:build first` };
		return { source };
	}
	/** @type {string[]} */
	const candidates = [];
	const inside = hints.filter((hint) => !outsideRepo(hint));
	for (const hint of inside) {
		for (let dir = path.posix.dirname(clean(hint)); dir !== "." && dir !== "" && dir !== "/"; dir = path.posix.dirname(dir))
			candidates.push(dir);
	}
	candidates.push(...DEFAULT_SOURCES);
	for (const candidate of [...new Set(candidates)]) {
		if (within(candidate, STUB_DIR) || !isDir(candidate)) continue;
		if (!inside.every((hint) => within(clean(hint), candidate))) continue;
		if (stubbed.every((relative) => existsSync(path.join(root, candidate, relative)))) return { source: candidate };
	}
	return {
		source: null,
		message: `cannot tell which folder holds the real declarations (tried ${[...new Set(candidates)].join(", ")}); run the repository's types:build, or set "source" in ${CONFIG_FILE}`
	};
}

/**
 * Reads and validates everything both commands need: the root package, the packaging manifest, the carve settings, the published
 * types targets and the source folder.
 * @param {string} root - Repository root (absolute).
 * @returns {Record<string, any>} The context; `results` holds any problems found.
 */
function loadContext(root) {
	const manifestFile = path.join(root, "package.json");
	if (!existsSync(manifestFile))
		throw new TypesUsageError(`no package.json in ${root}; run from the root of the repository or pass --root`);
	const manifest = readJson(manifestFile, "package.json");
	if (!manifest || typeof manifest !== "object" || typeof manifest.name !== "string" || manifest.name === "")
		throw new TypesUsageError("package.json has no name");
	/** @type {Result[]} */
	const results = [];
	const problem = (area, name, message) => results.push({ area, name, level: "problem", message });
	const rootName = manifest.name;
	const unscoped = rootName.split("/").pop();
	const typesName = `${rootName}-types`;
	const folder = `${unscoped}-types`;
	const packagingRel = `packaging/${folder}`;
	const outRel = `dist-packages/${folder}`;

	const packagingFile = `${packagingRel}/package.json`;
	const packaging = readJson(path.join(root, packagingFile), packagingFile);
	if (packaging === undefined) problem("packaging", packagingFile, `missing; it is required and must at least set "name": "${typesName}"`);
	else if (!packaging || typeof packaging !== "object" || Array.isArray(packaging))
		problem("packaging", packagingFile, "must be a JSON object");
	else {
		if (packaging.name !== typesName)
			problem(
				"packaging",
				packagingFile,
				`"name" must be "${typesName}" (the root name plus -types), not ${JSON.stringify(packaging.name ?? null)}`
			);
		if (packaging.private === true) problem("packaging", packagingFile, 'sets "private": true; the types package is published, remove it');
		if (packaging.description !== undefined && typeof packaging.description !== "string")
			problem("packaging", packagingFile, '"description" must be a string');
		if (packaging.keywords !== undefined && !(Array.isArray(packaging.keywords) && packaging.keywords.every((k) => typeof k === "string")))
			problem("packaging", packagingFile, '"keywords" must be an array of strings');
	}

	const config = validateConfig(readJson(path.join(root, CONFIG_FILE), CONFIG_FILE), results);

	/** @type {Leaf[]} */
	const leaves = [];
	const subpaths = subpathMap(manifest.exports);
	for (const [subpath, value] of Object.entries(subpaths)) {
		walkTypes(value, [], false, (conditions, target) =>
			leaves.push({ location: locate("exports", subpath, conditions), subpath, conditions, target })
		);
	}
	if (typeof manifest.types === "string") leaves.push({ location: "types", subpath: ".", conditions: [], target: manifest.types });
	/** @type {Leaf[]} */
	const importLeaves = [];
	const importsMap = manifest.imports && typeof manifest.imports === "object" ? manifest.imports : {};
	for (const [key, value] of Object.entries(importsMap)) {
		// An imports entry that points straight at a declaration file is type-only even without a `types` key.
		walkTypes(
			value,
			[],
			false,
			(conditions, target) => importLeaves.push({ location: locate("imports", key, conditions), subpath: key, conditions, target }),
			true
		);
	}
	if (leaves.length === 0)
		problem("types", "package.json", "has no published types targets (no `types` condition in exports and no top-level types field)");

	/** @type {string[]} */
	const hints = [];
	for (const value of Object.values(subpaths)) devTypes(value, false, false, hints);
	/** @type {string[]} */
	const stubbed = [];
	for (const leaf of leaves) {
		if (subpathsWithStar(leaf.subpath)) problem("types", leaf.location, `subpath patterns with "*" are not supported by the carve`);
		else if (outsideRepo(leaf.target)) problem("types", leaf.location, `"${leaf.target}" points outside the repository`);
		else if (!DECLARATION.test(leaf.target))
			problem("types", leaf.location, `"${leaf.target}" is not a declaration file (.d.ts, .d.mts or .d.cts)`);
		else if (leaf.target.startsWith(STUB_PREFIX)) stubbed.push(leaf.target.slice(STUB_PREFIX.length));
		else hints.push(leaf.target);
	}
	const picked = pickSource(root, config, hints, stubbed);
	if (picked.source === null) problem("source", CONFIG_FILE, /** @type {string} */ (picked.message));
	const source = picked.source;
	for (const leaf of leaves) {
		if (subpathsWithStar(leaf.subpath) || !DECLARATION.test(leaf.target) || leaf.target.startsWith(STUB_PREFIX)) continue;
		const target = clean(leaf.target);
		const suggestion =
			source && within(target, source) ? `"./${STUB_DIR}/${path.posix.relative(source, target)}"` : `a path under ./${STUB_DIR}/`;
		problem(
			"stub",
			leaf.location,
			`is "${leaf.target}"; the published types conditions must point at the stubs: ${suggestion}. Edit package.json (the build never writes it); the <pkg>-dev condition keeps pointing at the real declarations`
		);
	}
	return {
		root,
		manifest,
		rootName,
		typesName,
		folder,
		packagingRel,
		packagingFile,
		packaging,
		outRel,
		config,
		leaves,
		importLeaves,
		importsMap,
		subpaths,
		source,
		results
	};
}

/**
 * Whether an export subpath is a `*` pattern.
 * @param {string} subpath - The export key.
 * @returns {boolean} True for a pattern.
 */
function subpathsWithStar(subpath) {
	return subpath.includes("*");
}

/**
 * Works out the whole carve without writing anything: the files to copy, the stubs, the package.json and the README.
 * @param {Record<string, any>} ctx - From loadContext, with no problems.
 * @returns {{ files: Map<string, string>, stubs: Map<string, string>, packageJson: Record<string, any>, readme: string, warnings: Result[], problems: Result[] }} The plan.
 */
function planCarve(ctx) {
	const { root, manifest, rootName, typesName, source, config, leaves, outRel } = ctx;
	/** @type {Result[]} */
	const problems = [];
	/** @type {Result[]} */
	const warnings = [];
	const exclude = (config.exclude ?? []).map(globPattern);
	const includeMaps = config.includeMaps === true;
	const sourceDir = path.join(root, source);
	const skipDir = (relative) => {
		const repoRelative = source === "." ? relative : `${source}/${relative}`;
		return within(repoRelative, STUB_DIR) || within(repoRelative, "dist-packages") || repoRelative === "node_modules";
	};
	/** @type {Map<string, string>} carved path -> absolute source file */
	const files = new Map();
	for (const relative of listFiles(sourceDir, skipDir)) {
		if (!DECLARATION.test(relative) && !(includeMaps && DECLARATION_MAP.test(relative))) continue;
		if (exclude.some((pattern) => pattern.test(relative))) continue;
		files.set(relative, path.join(sourceDir, relative));
	}

	/** Maps a repository-relative target to its path in the carved package. */
	const carvedPath = (target) => {
		const relative = clean(target);
		return within(relative, source) ? (source === "." ? relative : path.posix.relative(source, relative)) : relative;
	};

	/** @type {Map<string, string>} stub repository path -> stub text */
	const stubs = new Map();
	for (const leaf of leaves) {
		const relative = leaf.target.slice(STUB_PREFIX.length);
		if (!files.has(relative)) {
			const real = `${source}/${relative}`;
			problems.push({
				area: "source",
				name: leaf.location,
				level: "problem",
				message: existsSync(path.join(root, real))
					? `${real} is excluded by "exclude" in ${CONFIG_FILE}, but package.json publishes it`
					: `no declaration at ${real}; run the repository's types:build first`
			});
			continue;
		}
		const stubPath = `${STUB_DIR}/${relative}`;
		if (stubs.has(stubPath)) continue;
		const specifier = leaf.subpath === "." ? typesName : `${typesName}/${leaf.subpath.slice(2)}`;
		const real = readFileSync(/** @type {string} */ (files.get(relative)), "utf8");
		stubs.set(stubPath, `export * from "${specifier}";\n${hasDefaultExport(real) ? `export { default } from "${specifier}";\n` : ""}`);
	}

	/** @type {Record<string, unknown>} */
	const carvedExports = {};
	for (const [subpath, value] of Object.entries(ctx.subpaths)) {
		const mirrored = mirrorTypes(
			value,
			false,
			(target) => `./${carvedPath(target.startsWith(STUB_PREFIX) ? `${source}/${target.slice(STUB_PREFIX.length)}` : target)}`
		);
		if (mirrored !== undefined) carvedExports[subpath] = mirrored;
	}

	// `#...` imports the carved declarations use, with the files they point at.
	/** @type {Record<string, unknown>} */
	const carvedImports = {};
	const queue = [...files.keys()].filter((relative) => DECLARATION.test(relative));
	const seen = new Set(queue);
	const addFile = (carved, absolute) => {
		if (files.has(carved)) return;
		files.set(carved, absolute);
		if (DECLARATION.test(carved) && !seen.has(carved)) {
			seen.add(carved);
			queue.push(carved);
		}
	};
	/** @type {Map<string, string>} package name -> first carved file that imports it */
	const bare = new Map();
	while (queue.length > 0) {
		const carved = /** @type {string} */ (queue.shift());
		const absolute = /** @type {string} */ (files.get(carved));
		for (const specifier of specifiersOf(readFileSync(absolute, "utf8"))) {
			if (specifier.startsWith("#")) {
				const match = matchImport(ctx.importsMap, specifier);
				const mirrored = match ? mirrorTypes(ctx.importsMap[match.key], false, (target) => `./${carvedPath(target)}`, true) : undefined;
				if (!match || mirrored === undefined) {
					warnings.push({
						area: "imports",
						name: specifier,
						level: "warning",
						message: `used in ${carved} but package.json imports has no types target for it; \`types check\` will fail`
					});
					continue;
				}
				if (Object.hasOwn(carvedImports, match.key)) continue;
				carvedImports[match.key] = mirrored;
				for (const leaf of ctx.importLeaves.filter((item) => item.subpath === match.key)) {
					const target = clean(leaf.target);
					if (target.startsWith("..") || path.isAbsolute(target)) {
						problems.push({
							area: "imports",
							name: leaf.location,
							level: "problem",
							message: `"${leaf.target}" points outside the repository`
						});
					} else if (target.includes("*")) {
						const pattern = globPattern(target.replace(/\*/g, "**"));
						const base =
							target
								.slice(0, target.indexOf("*"))
								.replace(/[^/]*$/, "")
								.replace(/\/$/, "") || ".";
						for (const relative of listFiles(path.join(root, base))) {
							const repoRelative = base === "." ? relative : `${base}/${relative}`;
							if (pattern.test(repoRelative)) addFile(carvedPath(repoRelative), path.join(root, repoRelative));
						}
					} else if (!existsSync(path.join(root, target))) {
						problems.push({ area: "imports", name: leaf.location, level: "problem", message: `"${leaf.target}" does not exist` });
					} else addFile(carvedPath(target), path.join(root, target));
				}
			} else if (isBare(specifier)) {
				const name = packageOf(specifier);
				if (name !== null && name !== rootName && name !== typesName && !bare.has(name)) bare.set(name, carved);
			} else if (specifier.startsWith(".") && !within(posix(path.relative(root, absolute)), source)) {
				// A file copied from outside `source` (through imports) brings the files it references along.
				for (const candidate of declarationCandidates(path.join(path.dirname(absolute), specifier))) {
					const repoRelative = posix(path.relative(root, candidate));
					if (!repoRelative.startsWith("..") && existsSync(candidate)) {
						addFile(carvedPath(repoRelative), candidate);
						break;
					}
				}
			}
		}
	}

	const version = typeof manifest.version === "string" ? manifest.version : "";
	const range = peerRange(version);
	if (range === null)
		problems.push({
			area: "package",
			name: "package.json",
			level: "problem",
			message: `"version" ${JSON.stringify(manifest.version ?? null)} is not a semver version`
		});
	if (!existsSync(path.join(root, "LICENSE")))
		problems.push({
			area: "license",
			name: "LICENSE",
			level: "problem",
			message: "the root has no LICENSE file; the types package ships a copy of it"
		});

	const packaging = ctx.packaging ?? {};
	/** @type {Record<string, any>} */
	const packageJson = { name: typesName, version, description: packaging.description ?? `TypeScript declarations for ${rootName}` };
	if (packaging.keywords) packageJson.keywords = packaging.keywords;
	for (const key of ["license", "author", "contributors", "funding"]) if (manifest[key] !== undefined) packageJson[key] = manifest[key];
	if (manifest.repository !== undefined) {
		const directory = existsSync(path.join(root, ctx.packagingRel)) ? ctx.packagingRel : outRel;
		packageJson.repository =
			typeof manifest.repository === "string"
				? { type: "git", url: manifest.repository, directory }
				: { ...manifest.repository, directory };
	}
	for (const key of ["bugs", "homepage", "publishConfig", "type", "engines"])
		if (manifest[key] !== undefined) packageJson[key] = manifest[key];
	const topLevel = leaves.find((leaf) => leaf.location === "types");
	if (topLevel) packageJson.types = `./${topLevel.target.slice(STUB_PREFIX.length)}`;
	if (Object.keys(carvedExports).length > 0) packageJson.exports = carvedExports;
	if (Object.keys(carvedImports).length > 0) packageJson.imports = carvedImports;
	const topEntries = [
		...new Set([...files.keys()].map((relative) => (relative.includes("/") ? `${relative.split("/")[0]}/` : relative)))
	].sort();
	packageJson.files = [...topEntries, "README.md", "LICENSE"];
	if (range !== null) {
		packageJson.peerDependencies = { [rootName]: range };
		packageJson.peerDependenciesMeta = { [rootName]: { optional: true } };
	}
	// Packages the declarations import become peers, with the root's own range, so a strict (pnpm) install can resolve them from the
	// types package. They are not optional: a consumer of the types package needs them to type-check.
	for (const [name, carved] of [...bare].sort(([a], [b]) => a.localeCompare(b))) {
		const declared = [manifest.dependencies, manifest.peerDependencies, manifest.optionalDependencies]
			.map((field) => (field && typeof field === "object" ? field[name] : undefined))
			.find((value) => typeof value === "string");
		if (declared === undefined) {
			problems.push({
				area: "dependencies",
				name,
				level: "problem",
				message: `${carved} imports "${name}", which ${rootName} does not list in dependencies or peerDependencies, so a consumer would not have it`
			});
			continue;
		}
		packageJson.peerDependencies = { ...(packageJson.peerDependencies ?? {}), [name]: declared };
	}

	const readmeFile = path.join(root, ctx.packagingRel, "README.md");
	const readme = existsSync(readmeFile) ? readFileSync(readmeFile, "utf8") : generatedReadme(rootName, typesName, manifest);
	return { files, stubs, packageJson, readme, readmeProvided: existsSync(readmeFile), includeMaps, warnings, problems };
}

/**
 * Writes the stubs and the carved package, then runs fix-headers on the carved package.
 * @param {Record<string, any>} ctx - From loadContext.
 * @param {{ headers: boolean }} options - Whether to run fix-headers.
 * @returns {{ results: Result[], ok: boolean }} The outcome.
 */
function build(ctx, options) {
	const results = [...ctx.results];
	if (results.some((result) => result.level === "problem")) return { results, ok: false };
	const plan = planCarve(ctx);
	results.push(...plan.warnings, ...plan.problems);
	if (plan.problems.length > 0) return { results, ok: false };
	const { root, outRel } = ctx;
	const outDir = path.join(root, outRel);
	const stubDir = path.join(root, STUB_DIR);
	rmSync(outDir, { recursive: true, force: true });
	rmSync(stubDir, { recursive: true, force: true });
	for (const [carved, absolute] of plan.files) {
		const target = path.join(outDir, carved);
		mkdirSync(path.dirname(target), { recursive: true });
		if (!plan.includeMaps && DECLARATION.test(carved))
			writeFileSync(target, readFileSync(absolute, "utf8").replace(SOURCE_MAP_COMMENT, ""));
		else copyFileSync(absolute, target);
	}
	writeFileSync(path.join(outDir, "package.json"), `${JSON.stringify(plan.packageJson, null, "\t")}\n`);
	writeFileSync(path.join(outDir, "README.md"), plan.readme);
	copyFileSync(path.join(root, "LICENSE"), path.join(outDir, "LICENSE"));
	for (const [stubPath, text] of plan.stubs) {
		mkdirSync(path.dirname(path.join(root, stubPath)), { recursive: true });
		writeFileSync(path.join(root, stubPath), text);
	}
	results.push(
		{ area: "stubs", name: STUB_DIR, level: "written", message: `${plan.stubs.size} stub(s) re-exporting ${ctx.typesName}` },
		{
			area: "package",
			name: outRel,
			level: "written",
			message: `${ctx.typesName}@${plan.packageJson.version}: ${plan.files.size} file(s), README.md (${plan.readmeProvided ? `from ${ctx.packagingRel}/README.md` : "generated"}), LICENSE${plan.includeMaps ? ", declaration maps included" : ""}`
		}
	);
	results.push(runHeaders(ctx, options.headers));
	return { results, ok: !results.some((result) => result.level === "problem") };
}

/**
 * Runs the repository's own fix-headers over the carved package, with the repository root as the working directory.
 * @param {Record<string, any>} ctx - From loadContext.
 * @param {boolean} enabled - False with --no-headers.
 * @returns {Result} The outcome.
 */
function runHeaders(ctx, enabled) {
	const name = "fix-headers";
	if (!enabled) return { area: "headers", name, level: "skipped", message: "--no-headers" };
	const bin = path.join(ctx.root, "node_modules", ".bin", process.platform === "win32" ? "fix-headers.cmd" : "fix-headers");
	if (!existsSync(bin))
		return {
			area: "headers",
			name,
			level: "warning",
			message: "not installed (node_modules/.bin/fix-headers); the carved files keep the headers they were built with"
		};
	if (!existsSync(path.join(ctx.root, HEADERS_CONFIG)))
		return { area: "headers", name, level: "warning", message: `${HEADERS_CONFIG} is missing; headers skipped` };
	const result = spawnSync(bin, ["--config", HEADERS_CONFIG, "--input", ctx.outRel], {
		cwd: ctx.root,
		encoding: "utf8",
		shell: process.platform === "win32"
	});
	if (result.status !== 0) {
		const output = `${result.stdout ?? ""}${result.stderr ?? ""}${result.error ? result.error.message : ""}`
			.trim()
			.split("\n")
			.slice(-10)
			.join("\n");
		return { area: "headers", name, level: "problem", message: `exited ${result.status ?? "abnormally"}:\n${output}` };
	}
	return { area: "headers", name, level: "ok", message: `ran over ${ctx.outRel}` };
}

/**
 * Lists every target string under a mirrored types value.
 * @param {unknown} node - A mirrored conditions value.
 * @returns {string[]} Targets.
 */
function targetsOf(node) {
	if (typeof node === "string") return [node];
	if (Array.isArray(node)) return node.flatMap(targetsOf);
	if (node && typeof node === "object") return Object.values(node).flatMap(targetsOf);
	return [];
}

/**
 * The target a consumer without custom conditions resolves: the first `types` leaf at the shallowest depth.
 * @param {unknown} node - A mirrored conditions value.
 * @returns {string | null} The target.
 */
function plainTarget(node) {
	if (typeof node === "string") return node;
	if (Array.isArray(node)) return node.map(plainTarget).find(Boolean) ?? null;
	if (node && typeof node === "object") {
		const record = /** @type {Record<string, unknown>} */ (node);
		for (const key of ["types", "import", "node", "default", "require"]) if (record[key] !== undefined) return plainTarget(record[key]);
		return plainTarget(Object.values(record)[0]);
	}
	return null;
}

/**
 * Checks that the stubs and the carved package resolve, then runs the tsc consumer check.
 * @param {Record<string, any>} ctx - From loadContext.
 * @param {{ noTsc: boolean, reason: string | undefined }} options - The command-line opt-out.
 * @returns {{ results: Result[], ok: boolean }} The outcome.
 */
function check(ctx, options) {
	const results = [...ctx.results];
	const problem = (area, name, message) => results.push({ area, name, level: "problem", message });
	const { root, rootName, typesName, outRel } = ctx;
	const outDir = path.join(root, outRel);

	// The opt-out is stated on every run, before anything else can fail.
	const configTsc = ctx.config.tsc ?? {};
	let tscReason = null;
	if (options.noTsc) tscReason = `skipped with --no-tsc: ${options.reason}`;
	else if (configTsc.enabled === false) {
		if (!configTsc.reason)
			problem(
				"tsc",
				CONFIG_FILE,
				'`tsc.enabled` is false without a `reason`; say why the consumer check is skipped: { "tsc": { "enabled": false, "reason": "..." } }'
			);
		else tscReason = `skipped by ${CONFIG_FILE}: ${configTsc.reason}`;
	}
	if (tscReason) results.push({ area: "tsc", name: "tsc", level: "note", message: tscReason });

	if (ctx.source === null || ctx.leaves.length === 0) return { results, ok: false };
	let stubsOk = 0;
	for (const leaf of ctx.leaves) {
		if (!leaf.target.startsWith(STUB_PREFIX)) continue;
		if (!existsSync(path.join(root, clean(leaf.target))))
			problem("stub", leaf.location, `${clean(leaf.target)} does not exist; run \`cldmv-configs types build\``);
		else stubsOk += 1;
	}
	const carvedManifest = readJson(path.join(outDir, "package.json"), `${outRel}/package.json`);
	if (carvedManifest === undefined) {
		problem("package", outRel, "does not exist; run `cldmv-configs types build` first");
		return { results, ok: false };
	}
	if (carvedManifest.name !== typesName)
		problem("package", `${outRel}/package.json`, `"name" is ${JSON.stringify(carvedManifest.name)}, expected "${typesName}"`);
	if (carvedManifest.version !== ctx.manifest.version)
		problem(
			"package",
			`${outRel}/package.json`,
			`"version" ${carvedManifest.version} does not match the root's ${ctx.manifest.version}; rebuild`
		);
	const carvedExports = carvedManifest.exports && typeof carvedManifest.exports === "object" ? carvedManifest.exports : {};
	const carvedImports = carvedManifest.imports && typeof carvedManifest.imports === "object" ? carvedManifest.imports : {};
	const inCarved = (target) => {
		const absolute = path.resolve(outDir, target);
		return absolute.startsWith(`${outDir}${path.sep}`) && existsSync(absolute);
	};

	// Every carved export target exists.
	for (const [subpath, value] of Object.entries(carvedExports)) {
		for (const target of targetsOf(value))
			if (!inCarved(target)) problem("package", `${outRel} exports[${JSON.stringify(subpath)}]`, `${target} does not exist`);
	}
	if (typeof carvedManifest.types === "string" && !inCarved(carvedManifest.types))
		problem("package", `${outRel} types`, `${carvedManifest.types} does not exist`);

	// Every stub re-exports a subpath the carved package has.
	const stubFiles = listFiles(path.join(root, STUB_DIR)).filter((relative) => DECLARATION.test(relative));
	/** @type {Map<string, boolean>} subpath -> has default export */
	const typedSubpaths = new Map();
	for (const relative of stubFiles) {
		const name = `${STUB_DIR}/${relative}`;
		const specifiers = specifiersOf(readFileSync(path.join(root, name), "utf8"));
		if (specifiers.length === 0) problem("stub", name, `re-exports nothing; expected \`export * from "${typesName}/..."\``);
		for (const specifier of specifiers) {
			if (specifier !== typesName && !specifier.startsWith(`${typesName}/`)) {
				problem("stub", name, `re-exports "${specifier}", which is not ${typesName}`);
				continue;
			}
			const subpath = specifier === typesName ? "." : `./${specifier.slice(typesName.length + 1)}`;
			const value = Object.keys(carvedExports).length > 0 ? carvedExports[subpath] : subpath === "." ? carvedManifest.types : undefined;
			if (value === undefined) problem("stub", name, `re-exports "${specifier}", but ${outRel}/package.json has no "${subpath}" export`);
		}
	}

	// Every #... import and relative import in the carved declarations resolves inside the carved package.
	for (const relative of listFiles(outDir).filter((file) => DECLARATION.test(file))) {
		const absolute = path.join(outDir, relative);
		for (const specifier of specifiersOf(readFileSync(absolute, "utf8"))) {
			if (specifier.startsWith("#")) {
				const match = matchImport(carvedImports, specifier);
				if (!match) {
					problem("imports", `${outRel}/${relative}`, `uses "${specifier}", which ${outRel}/package.json imports does not map`);
					continue;
				}
				for (const target of targetsOf(carvedImports[match.key])) {
					const resolved = match.star === null ? target : target.replace(/\*/g, match.star);
					if (!inCarved(resolved)) problem("imports", `${outRel}/${relative}`, `"${specifier}" maps to ${resolved}, which does not exist`);
				}
			} else if (isBare(specifier)) {
				const name = packageOf(specifier);
				const peers = carvedManifest.peerDependencies ?? {};
				if (name !== null && name !== rootName && name !== typesName && !Object.hasOwn(peers, name))
					problem(
						"dependencies",
						`${outRel}/${relative}`,
						`imports "${name}", which ${outRel}/package.json does not list in peerDependencies; rebuild`
					);
			} else if (specifier.startsWith("./") || specifier.startsWith("../")) {
				const candidates = declarationCandidates(path.resolve(path.dirname(absolute), specifier));
				const hit = candidates.find((candidate) => candidate.startsWith(`${outDir}${path.sep}`) && existsSync(candidate));
				if (!hit) problem("imports", `${outRel}/${relative}`, `imports "${specifier}", which does not resolve inside ${outRel}`);
			}
		}
	}
	for (const [subpath, value] of Object.entries(carvedExports)) {
		const target = plainTarget(value);
		typedSubpaths.set(subpath, target !== null && inCarved(target) && hasDefaultExport(readFileSync(path.resolve(outDir, target), "utf8")));
	}
	if (Object.keys(carvedExports).length === 0 && typeof carvedManifest.types === "string" && inCarved(carvedManifest.types)) {
		typedSubpaths.set(".", hasDefaultExport(readFileSync(path.resolve(outDir, carvedManifest.types), "utf8")));
	}
	const failedSoFar = results.some((result) => result.level === "problem");
	if (!failedSoFar)
		results.push({
			area: "resolution",
			name: "resolution",
			level: "ok",
			message: `${stubsOk} published types target(s) point at stubs that re-export ${typedSubpaths.size} subpath(s) of ${typesName}`
		});

	if (tscReason === null && !(configTsc.enabled === false)) {
		if (failedSoFar) results.push({ area: "tsc", name: "tsc", level: "skipped", message: "fix the problems above first" });
		else results.push(...consumerCheck(ctx, typedSubpaths, carvedManifest));
	}
	return { results, ok: !results.some((result) => result.level === "problem") };
}

/**
 * The generated consumer: one namespace import per typed subpath, plus a default import where the declaration has one.
 * @param {string} rootName - The runtime package name.
 * @param {Map<string, boolean>} subpaths - Typed subpaths and whether each has a default export.
 * @returns {string} TypeScript source.
 */
function consumerSource(rootName, subpaths) {
	const lines = [];
	const names = [];
	let index = 0;
	for (const [subpath, hasDefault] of subpaths) {
		const specifier = subpath === "." ? rootName : `${rootName}/${subpath.slice(2)}`;
		lines.push(`import * as ns${index} from "${specifier}";`);
		names.push(`ns${index}`);
		if (hasDefault) {
			lines.push(`import def${index} from "${specifier}";`);
			names.push(`def${index}`);
		}
		index += 1;
	}
	return `${lines.join("\n")}\n\nexport { ${names.join(", ")} };\n`;
}

/**
 * Runs npm with the given arguments: the npm that started this process when there is one, otherwise `npm` from PATH.
 * @param {string[]} args - npm arguments.
 * @param {string} cwd - Working directory.
 * @returns {import("node:child_process").SpawnSyncReturns<string>} The result.
 */
function runNpm(args, cwd) {
	const execpath = process.env.npm_execpath;
	if (execpath && /npm-cli\.c?js$/.test(execpath)) return spawnSync(process.execPath, [execpath, ...args], { cwd, encoding: "utf8" });
	return spawnSync("npm", args, { cwd, encoding: "utf8", shell: process.platform === "win32" });
}

/**
 * The files `npm pack` would publish for the root package, without running any scripts.
 * @param {string} root - Repository root.
 * @returns {{ files: string[] } | { error: string }} Repository-relative paths, or why they could not be listed.
 */
function publishedFiles(root) {
	const result = runNpm(["pack", "--dry-run", "--json", "--ignore-scripts"], root);
	if (result.status !== 0) return { error: `${result.stderr ?? ""}${result.error?.message ?? ""}`.trim().split("\n").slice(-5).join("\n") };
	try {
		const parsed = JSON.parse(result.stdout);
		const entry = Array.isArray(parsed) ? parsed[0] : parsed;
		return { files: entry.files.map((/** @type {{ path: string }} */ file) => file.path.replace(/\\/g, "/")) };
	} catch (error) {
		return { error: `could not read npm pack --json output: ${/** @type {Error} */ (error).message}` };
	}
}

/** Prefix of the consumer check's temporary project in the system temp folder. */
const TEMP_PREFIX = "cldmv-types-check-";

/** Conditions every consumer run already covers; any other condition on a types leaf gets a run of its own. */
const COVERED_CONDITIONS = new Set(["types", "import", "require", "default", "node", "browser", "module-sync"]);

/**
 * Type-checks a generated consumer against the root package (through its stubs) and the carved package, installed side by side in a
 * temporary project outside the repository, with the repository's own typescript. The root package is installed as the files
 * `npm pack` would publish, and the carved package's peers are linked in from the repository's node_modules, so a stub left out of
 * `files` or a package the declarations import without declaring it fails the check.
 * @param {Record<string, any>} ctx - From loadContext.
 * @param {Map<string, boolean>} subpaths - Typed subpaths and whether each has a default export.
 * @param {Record<string, any>} carvedManifest - The carved package's package.json.
 * @returns {Result[]} One result per tsc run, or the problems that kept it from running.
 */
function consumerCheck(ctx, subpaths, carvedManifest) {
	const { root, rootName, typesName } = ctx;
	const tsPackage = readJson(path.join(root, "node_modules", "typescript", "package.json"), "node_modules/typescript/package.json");
	const tscBin = tsPackage?.bin?.tsc;
	if (!tscBin)
		return [
			{
				area: "tsc",
				name: "tsc",
				level: "problem",
				message:
					'the consumer check needs the repository\'s own typescript (node_modules/typescript); install it (npm install -D typescript) or opt out with a reason: --no-tsc --reason "<text>"'
			}
		];
	const packed = publishedFiles(root);
	if ("error" in packed)
		return [
			{ area: "tsc", name: "npm pack", level: "problem", message: `could not list the files the root package publishes:\n${packed.error}` }
		];
	const published = new Set(packed.files);
	const unpublished = ctx.leaves
		.filter((/** @type {Leaf} */ leaf) => leaf.target.startsWith(STUB_PREFIX) && !published.has(clean(leaf.target)))
		.map((/** @type {Leaf} */ leaf) => clean(leaf.target));
	if (unpublished.length > 0)
		return [
			{
				area: "files",
				name: "package.json",
				level: "problem",
				message: `the root package would not publish ${[...new Set(unpublished)].join(", ")}; add ${STUB_DIR}/ to "files"`
			}
		];

	const hasNodeTypes = existsSync(path.join(root, "node_modules", "@types", "node", "package.json"));
	const browser = ctx.leaves.some((/** @type {Leaf} */ leaf) => leaf.conditions.includes("browser"));
	// CommonJS consumers exist when the package exports a `require` entry anywhere, or ships .d.cts declarations.
	const hasRequire = (/** @type {unknown} */ node) =>
		Array.isArray(node)
			? node.some(hasRequire)
			: !!node &&
				typeof node === "object" &&
				Object.entries(node).some(([key, value]) => !isDevCondition(key) && (key === "require" || hasRequire(value)));
	const cjs = hasRequire(ctx.manifest.exports) || ctx.leaves.some((/** @type {Leaf} */ leaf) => leaf.target.endsWith(".d.cts"));
	const extraConditions = [
		...new Set(ctx.leaves.flatMap((/** @type {Leaf} */ leaf) => leaf.conditions.filter((c) => !COVERED_CONDITIONS.has(c))))
	].sort();
	// A deliberate exception to keeping scratch in the repository's tmp/: the temporary project lives in the system temp folder because
	// module resolution walks up through every parent node_modules. Under the repository it would find packages in the repository's own
	// node_modules and hide a dependency the published types package doesn't declare. It is removed on every exit path: the finally
	// below covers success and failure, and the signal handlers cover SIGINT, SIGTERM and SIGHUP.
	const dir = mkdtempSync(path.join(os.tmpdir(), TEMP_PREFIX));
	const modules = path.join(dir, "node_modules");
	const corePath = path.join(modules, ...rootName.split("/"));
	const typesCopy = path.join(modules, ...typesName.split("/"));
	/** @type {string[]} */
	const links = [];
	/** @type {Result[]} */
	const results = [];
	let cleaned = false;
	/**
	 * Removes the links into the repository's node_modules on their own first, and the temporary project only when every one is gone, so
	 * the recursive delete can never reach the repository. Safe to call more than once.
	 * @returns {boolean} False when a link could not be removed and the project was left in place.
	 */
	const cleanup = () => {
		if (cleaned) return true;
		cleaned = true;
		let linksGone = true;
		for (const link of links) {
			try {
				rmSync(link, { force: true });
			} catch {
				/* checked below */
			}
			try {
				lstatSync(link);
				linksGone = false;
			} catch {
				/* gone */
			}
		}
		if (linksGone) rmSync(dir, { recursive: true, force: true });
		return linksGone;
	};
	const signals = /** @type {const} */ (["SIGINT", "SIGTERM", "SIGHUP"]);
	/** @param {NodeJS.Signals} signal - The signal received. */
	const onSignal = (signal) => {
		cleanup();
		for (const name of signals) process.removeListener(name, onSignal);
		// Re-raise with no listener left, so the process ends the way the signal asked.
		process.kill(process.pid, signal);
	};
	for (const name of signals) process.on(name, onSignal);
	try {
		// Its own package.json keeps the temporary project from resolving the root package by self-reference.
		writeFileSync(
			path.join(dir, "package.json"),
			`${JSON.stringify({ name: "cldmv-configs-types-consumer", private: true, type: "module" })}\n`
		);
		for (const file of published) {
			const from = path.join(root, file);
			if (!existsSync(from)) continue;
			mkdirSync(path.dirname(path.join(corePath, file)), { recursive: true });
			copyFileSync(from, path.join(corePath, file));
		}
		cpSync(path.join(root, ctx.outRel), typesCopy, { recursive: true });
		const peers = Object.keys(carvedManifest.peerDependencies ?? {}).filter((name) => name !== rootName);
		if (hasNodeTypes) peers.push("@types/node");
		for (const name of peers) {
			const from = path.join(root, "node_modules", ...name.split("/"));
			const to = path.join(modules, ...name.split("/"));
			if (!existsSync(from) || existsSync(to)) continue;
			mkdirSync(path.dirname(to), { recursive: true });
			symlinkSync(from, to, "junction");
			links.push(to);
		}
		const consumer = consumerSource(rootName, subpaths);
		writeFileSync(path.join(dir, "consumer.mts"), consumer);
		if (cjs) writeFileSync(path.join(dir, "consumer.cts"), consumer);
		const nodeTypes = hasNodeTypes ? ["node"] : [];
		const withNode = hasNodeTypes ? " with @types/node" : " (no @types/node installed)";
		const runs = [
			{
				label: `nodenext${withNode}${cjs ? ", ESM and CommonJS consumers" : ""}`,
				module: "nodenext",
				moduleResolution: "nodenext",
				types: nodeTypes,
				cjs
			},
			// A package that declares a browser condition promises declarations that work without Node's globals, so its bundler run
			// leaves @types/node out to prove it. Any other package is a Node package and gets @types/node in both runs.
			browser
				? {
						label: "bundler (browser) without @types/node",
						module: "esnext",
						moduleResolution: "bundler",
						types: [],
						conditions: ["browser"]
					}
				: { label: `bundler${withNode}`, module: "esnext", moduleResolution: "bundler", types: nodeTypes },
			...extraConditions.map((condition) => ({
				label: `nodenext with the "${condition}" condition`,
				module: "nodenext",
				moduleResolution: "nodenext",
				types: nodeTypes,
				conditions: [condition],
				cjs
			}))
		];
		for (const [index, run] of runs.entries()) {
			const tsconfig = `tsconfig.${index}.json`;
			const compilerOptions = {
				module: run.module,
				moduleResolution: run.moduleResolution,
				target: "es2022",
				strict: true,
				noEmit: true,
				skipLibCheck: false,
				types: run.types,
				...(run.conditions ? { customConditions: run.conditions } : {})
			};
			const files = run.cjs ? ["consumer.mts", "consumer.cts"] : ["consumer.mts"];
			writeFileSync(path.join(dir, tsconfig), `${JSON.stringify({ compilerOptions, files }, null, "\t")}\n`);
			const result = spawnSync(
				process.execPath,
				[path.join(root, "node_modules", "typescript", tscBin), "-p", tsconfig, "--pretty", "false"],
				{ cwd: dir, encoding: "utf8" }
			);
			if (result.signal) {
				// tsc was stopped by a signal (Ctrl+C reaches the whole process group): stop here, the finally cleans up.
				results.push({ area: "tsc", name: `tsc ${run.label}`, level: "problem", message: `tsc was stopped by ${result.signal}` });
				break;
			}
			if (result.status === 0)
				results.push({
					area: "tsc",
					name: `tsc ${run.label}`,
					level: "ok",
					message: `the consumer type-checks (${subpaths.size} subpath(s))`
				});
			else {
				const output = `${result.stdout ?? ""}${result.stderr ?? ""}`
					.trim()
					.split(dir + path.sep)
					.join("")
					.split("\n")
					.slice(0, 20)
					.join("\n");
				results.push({ area: "tsc", name: `tsc ${run.label}`, level: "problem", message: `the consumer does not type-check:\n${output}` });
			}
		}
	} finally {
		if (!cleanup())
			results.push({
				area: "tsc",
				name: "cleanup",
				level: "problem",
				message: `could not remove the links in ${dir}; left it in place rather than delete through them`
			});
		// A signal that arrived while tsc ran is delivered once the event loop turns, which is after this function returns; keep the
		// handlers until then (setImmediate runs after that delivery) so it still ends the process.
		setImmediate(() => {
			for (const name of signals) process.removeListener(name, onSignal);
		});
	}
	return results;
}

/**
 * Entry point for `cldmv-configs types ...`.
 * @param {string[]} argv - Arguments after `types`.
 * @returns {number} The exit code.
 */
export function runTypes(argv) {
	let json = false;
	try {
		const { command, flags, values } = parseArgs(argv);
		json = flags.has("--json");
		if (command === undefined) {
			console.log(HELP.main);
			return flags.has("--help") ? 0 : 2;
		}
		if (command !== "build" && command !== "check") throw new TypesUsageError(`unknown types command "${command}"`);
		if (flags.has("--help")) {
			console.log(HELP[command]);
			return 0;
		}
		for (const flag of flags) if (!ALLOWED[command].has(flag)) throw new TypesUsageError(`unknown option ${flag} for "types ${command}"`);
		for (const option of Object.keys(values)) {
			if (option === "--reason" && command !== "check") throw new TypesUsageError(`unknown option --reason for "types ${command}"`);
		}
		const noTsc = flags.has("--no-tsc");
		const reason = values["--reason"]?.trim();
		if (noTsc && !reason) throw new TypesUsageError('--no-tsc needs --reason "<why the tsc consumer check is skipped>"');
		if (values["--reason"] !== undefined && !noTsc) throw new TypesUsageError("--reason only applies together with --no-tsc");
		const root = path.resolve(values["--root"] ?? process.cwd());
		if (!existsSync(root) || !statSync(root).isDirectory()) throw new TypesUsageError(`--root ${values["--root"]} is not a directory`);
		const ctx = loadContext(root);
		const outcome = command === "build" ? build(ctx, { headers: !flags.has("--no-headers") }) : check(ctx, { noTsc, reason });
		const problems = outcome.results.filter((result) => result.level === "problem").length;
		const warnings = outcome.results.filter((result) => result.level === "warning").length;
		if (json) {
			console.log(
				JSON.stringify(
					{ command: `types ${command}`, ok: outcome.ok, package: ctx.typesName, problems, warnings, results: outcome.results },
					null,
					2
				)
			);
		} else {
			for (const result of outcome.results) console.log(`${result.level.padEnd(8)} ${result.name}: ${result.message}`);
			console.log(`${problems} problem(s), ${warnings} warning(s)`);
		}
		return outcome.ok ? 0 : 1;
	} catch (error) {
		const message = /** @type {Error} */ (error).message;
		if (json) console.log(JSON.stringify({ ok: false, error: message }));
		else console.error(`cldmv-configs: ${message}\nRun "cldmv-configs types --help" for usage.`);
		return 2;
	}
}
