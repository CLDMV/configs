/**
 *
 *	@Project: @cldmv/configs
 *	@Filename: tests/types.test.vitest.mjs
 *	@Date: 2026-11-30T00:43:38-08:00 (1796028218)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-21T19:36:55-08:00 (1797910615)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

/**
 * @fileoverview `cldmv-configs types build|check`: the stubs, the carved `<pkg>-types` package, the root-package checks, the resolution
 * checks, the tsc consumer check and its opt-out, and the exit codes. Each test builds a small fixture repository under the repository's
 * `tmp/`, shaped after a real fleet package (lib-process: one entry; uuid: conditional exports and an `imports` map; gh-broker: `.d.ts`
 * under `types/core`). The tsc tests link this repository's own `typescript` and `@types/node` into the fixture.
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { root } from "./helpers/package.mjs";

const bin = path.join(root, "bin", "cldmv-configs.mjs");
const scratch = path.join(root, "tmp", "types-tests");
mkdirSync(scratch, { recursive: true });

afterAll(() => {
	rmSync(scratch, { recursive: true, force: true });
});

const LICENSE_TEXT = "Apache License\nVersion 2.0, January 2004\n";

/**
 * Writes a file, creating its folder.
 * @param {string} dir - Repository root.
 * @param {string} file - Relative path.
 * @param {string | object} content - Text, or a value written as tab-indented JSON.
 * @returns {void}
 */
function put(dir, file, content) {
	const target = path.join(dir, file);
	mkdirSync(path.dirname(target), { recursive: true });
	writeFileSync(target, typeof content === "string" ? content : `${JSON.stringify(content, null, "\t")}\n`);
}

/**
 * Creates a fixture repository.
 * @param {{ manifest: Record<string, any>, files?: Record<string, string | object>, packaging?: Record<string, any> | null, license?: boolean, tools?: boolean }} spec
 *   The root package.json, extra files, the packaging manifest (null for none, default `{ name: "<root>-types" }`), whether to write a
 *   LICENSE, and whether to link typescript and @types/node.
 * @returns {string} The repository path.
 */
function fixture({ manifest, files = {}, packaging, license = true, tools = false }) {
	const dir = mkdtempSync(path.join(scratch, "repo-"));
	put(dir, "package.json", manifest);
	if (license) put(dir, "LICENSE", LICENSE_TEXT);
	const unscoped = manifest.name.split("/").pop();
	if (packaging !== null) put(dir, `packaging/${unscoped}-types/package.json`, packaging ?? { name: `${manifest.name}-types` });
	for (const [file, content] of Object.entries(files)) put(dir, file, content);
	if (tools) {
		mkdirSync(path.join(dir, "node_modules", "@types"), { recursive: true });
		symlinkSync(path.join(root, "node_modules", "typescript"), path.join(dir, "node_modules", "typescript"), "junction");
		symlinkSync(path.join(root, "node_modules", "@types", "node"), path.join(dir, "node_modules", "@types", "node"), "junction");
	}
	return dir;
}

/**
 * Runs the bin.
 * @param {string} cwd - Working directory.
 * @param {...string} args - Command-line arguments.
 * @returns {{ status: number | null, stdout: string, stderr: string }} The result.
 */
function run(cwd, ...args) {
	return runEnv(cwd, {}, ...args);
}

/**
 * Runs the bin with extra environment variables.
 * @param {string} cwd - Working directory.
 * @param {Record<string, string>} env - Added to the environment.
 * @param {...string} args - Command-line arguments.
 * @returns {{ status: number | null, stdout: string, stderr: string }} The result.
 */
function runEnv(cwd, env, ...args) {
	const result = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: "utf8", timeout: 60_000, env: { ...process.env, ...env } });
	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/**
 * Starts the bin without waiting, with extra environment variables.
 * @param {string} cwd - Working directory.
 * @param {Record<string, string>} env - Added to the environment.
 * @param {...string} args - Command-line arguments.
 * @returns {import("node:child_process").ChildProcess} The child.
 */
function start(cwd, env, ...args) {
	return spawn(process.execPath, [bin, ...args], { cwd, env: { ...process.env, ...env }, stdio: "ignore" });
}

/**
 * A fresh, empty folder to stand in for the system temp folder (TMPDIR), so a test can see what the check leaves there.
 * @returns {string} The folder.
 */
const fakeTmp = () => mkdtempSync(path.join(scratch, "os-tmp-"));

/**
 * The consumer check's temporary projects in a temp folder (Node's own compile cache may sit beside them).
 * @param {string} tmp - The temp folder.
 * @returns {string[]} Their names.
 */
const checkProjects = (tmp) => readdirSync(tmp).filter((name) => name.startsWith("cldmv-types-check-"));

const read = (dir, file) => readFileSync(path.join(dir, file), "utf8");
const readJson = (dir, file) => JSON.parse(read(dir, file));

const COMMON = {
	license: "Apache-2.0",
	author: { name: "Shinrai", company: "CLDMV" },
	repository: { type: "git", url: "git+https://github.com/CLDMV/example.git" },
	bugs: { url: "https://github.com/CLDMV/example/issues" },
	homepage: "https://github.com/CLDMV/example#readme",
	publishConfig: { access: "public" },
	type: "module"
};

/** lib-process: one entry, a dev condition, the top-level types field. */
function plainRepo(options = {}) {
	return fixture({
		manifest: {
			name: "@cldmv/lib-process",
			version: "1.4.2",
			...COMMON,
			engines: { node: ">=20" },
			types: "./types/stub/index.d.mts",
			exports: {
				".": {
					"lib-process-dev": { types: "./types/src/index.d.mts", import: "./src/index.mjs" },
					types: "./types/stub/index.d.mts",
					import: "./dist/index.mjs"
				}
			}
		},
		files: {
			"types/src/index.d.mts":
				'export declare function spawn(command: string): Promise<number>;\nexport type { Options } from "./options.mjs";\n//# sourceMappingURL=index.d.mts.map\n',
			"types/src/index.d.mts.map": '{"version":3,"file":"index.d.mts","sources":["../../src/index.mjs"],"mappings":""}\n',
			"types/src/options.d.mts": "export interface Options {\n\tcwd?: string;\n}\n//# sourceMappingURL=options.d.mts.map\n",
			"types/src/options.d.mts.map": '{"version":3,"file":"options.d.mts","sources":["../../src/options.mjs"],"mappings":""}\n',
			...options.files
		},
		...options.fixture
	});
}

/** uuid: conditional exports with a browser variant, and an `imports` map pointing into typings/. */
function uuidRepo(options = {}) {
	return fixture({
		manifest: {
			name: "@cldmv/uuid",
			version: "2.0.1",
			...COMMON,
			types: "./types/stub/index.d.mts",
			exports: {
				".": {
					"uuid-dev": { types: "./types/src/index.d.mts", import: "./src/index.mjs" },
					types: "./types/stub/index.d.mts",
					import: "./dist/index.mjs"
				},
				"./rng": {
					"uuid-dev": { browser: "./src/lib/rng-browser.mjs", import: "./src/lib/rng.mjs" },
					browser: { types: "./types/stub/lib/rng-browser.d.mts", default: "./dist/lib/rng-browser.mjs" },
					types: "./types/stub/lib/rng.d.mts",
					import: "./dist/lib/rng.mjs"
				},
				"./package.json": "./package.json"
			},
			imports: {
				"#bytes-type": {
					types: { browser: "./typings/bytes.d.mts", node: "./typings/bytes-node.d.mts", default: "./typings/bytes.d.mts" }
				},
				"#unused": { types: "./typings/unused.d.mts" }
			}
		},
		files: {
			"types/src/index.d.mts":
				'export type Bytes = import("#bytes-type").Bytes;\nexport declare function v4(): string;\nexport declare function bytes(): Bytes;\n',
			"types/src/lib/rng.d.mts": "export default function rng(): Uint8Array;\n",
			"types/src/lib/rng-browser.d.mts": "declare function rng(): Uint8Array;\nexport { rng as default };\n",
			"typings/bytes.d.mts": "export type Bytes = Uint8Array;\n",
			"typings/bytes-node.d.mts": "export type Bytes = Buffer;\n",
			"typings/unused.d.mts": "export type Unused = string;\n",
			...options.files
		},
		...options.fixture
	});
}

/** gh-broker: `.d.ts` declarations under types/core, two subpaths sharing one target, no dev condition. */
function brokerRepo(options = {}) {
	return fixture({
		manifest: {
			name: "@cldmv/gh-broker",
			version: "0.12.3",
			...COMMON,
			type: undefined,
			types: "./types/stub/index.d.ts",
			exports: {
				".": { types: "./types/stub/index.d.ts", require: "./dist/core/index.cjs", default: "./dist/core/index.mjs" },
				"./package.json": "./package.json",
				"./core": { types: "./types/stub/index.d.ts", require: "./dist/core/index.cjs", default: "./dist/core/index.mjs" }
			}
		},
		files: {
			"types/core/index.d.ts": 'export declare function route(owner: string): string;\nexport * from "./tools";\n',
			"types/core/tools.d.ts": "export declare const tools: readonly string[];\n",
			...options.files
		},
		...options.fixture
	});
}

describe("types usage", () => {
	const dir = plainRepo();

	it("prints help with exit 0 and lists types in the main help", () => {
		for (const args of [
			["types", "--help"],
			["types", "build", "--help"],
			["types", "check", "-h"]
		]) {
			const result = run(dir, ...args);
			expect(result.status, args.join(" ")).toBe(0);
			expect(result.stdout).toContain("Usage: cldmv-configs types");
		}
		expect(run(dir, "--help").stdout).toContain("types    Build (types build) and check (types check)");
	});

	it("exits 2 with no subcommand, an unknown subcommand, an unknown option or a stray argument", () => {
		expect(run(dir, "types").status).toBe(2);
		expect(run(dir, "types", "publish").status).toBe(2);
		expect(run(dir, "types", "build", "--no-tsc").status).toBe(2);
		expect(run(dir, "types", "check", "--no-headers").status).toBe(2);
		expect(run(dir, "types", "build", "--reason", "x").status).toBe(2);
		expect(run(dir, "types", "build", "extra").status).toBe(2);
		expect(run(dir, "types", "build", "--root").status).toBe(2);
		const bad = run(dir, "types", "bogus");
		expect(bad.stderr).toContain('unknown types command "bogus"');
	});

	it("exits 2 outside a package, for a --root that is not a folder, and for unreadable JSON", () => {
		const empty = mkdtempSync(path.join(scratch, "empty-"));
		expect(run(empty, "types", "build").status).toBe(2);
		expect(JSON.parse(run(empty, "types", "check", "--json").stdout)).toMatchObject({ ok: false });
		expect(run(dir, "types", "build", "--root", path.join(dir, "nope")).status).toBe(2);
		const broken = plainRepo({ files: { ".configs/types-package.json": "{ nope" } });
		const result = run(broken, "types", "build", "--no-headers");
		expect(result.status).toBe(2);
		expect(result.stderr).toContain(".configs/types-package.json is not valid JSON");
		const brokenPackaging = plainRepo({ files: { "packaging/lib-process-types/package.json": "{" } });
		expect(run(brokenPackaging, "types", "build", "--no-headers").status).toBe(2);
	});

	it("runs against another folder with --root", () => {
		const elsewhere = mkdtempSync(path.join(scratch, "cwd-"));
		const result = run(elsewhere, "types", "build", "--root", dir, "--no-headers");
		expect(result.status, result.stdout).toBe(0);
		expect(existsSync(path.join(dir, "dist-packages/lib-process-types/package.json"))).toBe(true);
	});
});

describe("types build: a plain single-entry package (lib-process)", () => {
	const dir = plainRepo();
	const before = read(dir, "package.json");
	const result = run(dir, "types", "build", "--no-headers");
	const out = "dist-packages/lib-process-types";

	it("exits 0 and reports what it wrote", () => {
		expect(result.status, result.stdout + result.stderr).toBe(0);
		expect(result.stdout).toContain("written  types/stub: 1 stub(s) re-exporting @cldmv/lib-process-types");
		expect(result.stdout).toContain("@cldmv/lib-process-types@1.4.2");
		expect(result.stdout).toContain("skipped  fix-headers: --no-headers");
		expect(result.stdout).toContain("0 problem(s), 0 warning(s)");
	});

	it("never writes the root package.json", () => {
		expect(read(dir, "package.json")).toBe(before);
	});

	it("writes one stub re-exporting the root subpath, with no default line when there is no default export", () => {
		expect(readdirSync(path.join(dir, "types/stub"))).toEqual(["index.d.mts"]);
		expect(read(dir, "types/stub/index.d.mts")).toBe('export * from "@cldmv/lib-process-types";\n');
	});

	it("copies the declarations, strips sourceMappingURL comments and leaves the maps out", () => {
		expect(read(dir, `${out}/index.d.mts`)).toBe(
			'export declare function spawn(command: string): Promise<number>;\nexport type { Options } from "./options.mjs";\n'
		);
		expect(read(dir, `${out}/options.d.mts`)).not.toContain("sourceMappingURL");
		expect(existsSync(path.join(dir, `${out}/index.d.mts.map`))).toBe(false);
	});

	it("builds the package.json from the three layers", () => {
		const carved = readJson(dir, `${out}/package.json`);
		expect(carved).toEqual({
			name: "@cldmv/lib-process-types",
			version: "1.4.2",
			description: "TypeScript declarations for @cldmv/lib-process",
			license: "Apache-2.0",
			author: { name: "Shinrai", company: "CLDMV" },
			repository: { type: "git", url: "git+https://github.com/CLDMV/example.git", directory: "packaging/lib-process-types" },
			bugs: { url: "https://github.com/CLDMV/example/issues" },
			homepage: "https://github.com/CLDMV/example#readme",
			publishConfig: { access: "public" },
			type: "module",
			engines: { node: ">=20" },
			types: "./index.d.mts",
			exports: { ".": { types: "./index.d.mts" } },
			files: ["index.d.mts", "options.d.mts", "README.md", "LICENSE"],
			peerDependencies: { "@cldmv/lib-process": "^1.0.0" },
			peerDependenciesMeta: { "@cldmv/lib-process": { optional: true } }
		});
		expect(read(dir, `${out}/package.json`)).toMatch(/^\{\n\t"name"/);
	});

	it("copies LICENSE and generates the README", () => {
		expect(read(dir, `${out}/LICENSE`)).toBe(LICENSE_TEXT);
		const readme = read(dir, `${out}/README.md`);
		expect(readme).toContain("# @cldmv/lib-process-types");
		expect(readme).toContain(
			"[`@cldmv/lib-process`](https://www.npmjs.com/package/@cldmv/lib-process) ([GitHub](https://github.com/CLDMV/example))"
		);
		expect(readme).toContain("npm install @cldmv/lib-process\nnpm install -D @cldmv/lib-process-types");
		expect(readme).toContain("The version always matches `@cldmv/lib-process`, and the license is the main package's (Apache-2.0).");
	});

	it("prints a machine-readable summary with --json", () => {
		const summary = JSON.parse(run(dir, "types", "build", "--no-headers", "--json").stdout);
		expect(summary).toMatchObject({ command: "types build", ok: true, package: "@cldmv/lib-process-types", problems: 0, warnings: 0 });
		expect(summary.results.map((item) => item.level)).toEqual(["written", "written", "skipped"]);
	});
});

describe("types build: conditional exports and an imports map (uuid)", () => {
	const dir = uuidRepo();
	const result = run(dir, "types", "build", "--no-headers");
	const out = "dist-packages/uuid-types";
	const carved = readJson(dir, `${out}/package.json`);

	it("exits 0", () => {
		expect(result.status, result.stdout).toBe(0);
	});

	it("mirrors the root's types-condition nesting with the leaf paths rewritten, and drops non-types exports", () => {
		expect(carved.exports).toEqual({
			".": { types: "./index.d.mts" },
			"./rng": { browser: { types: "./lib/rng-browser.d.mts" }, types: "./lib/rng.d.mts" }
		});
		expect(Object.keys(carved.exports["./rng"])).toEqual(["browser", "types"]);
	});

	it("carries the #imports the declarations use, with their files, and skips unused ones", () => {
		expect(carved.imports).toEqual({
			"#bytes-type": { types: { browser: "./typings/bytes.d.mts", node: "./typings/bytes-node.d.mts", default: "./typings/bytes.d.mts" } }
		});
		expect(read(dir, `${out}/typings/bytes-node.d.mts`)).toBe("export type Bytes = Buffer;\n");
		expect(existsSync(path.join(dir, `${out}/typings/unused.d.mts`))).toBe(false);
		expect(carved.files).toEqual(["index.d.mts", "lib/", "typings/", "README.md", "LICENSE"]);
	});

	it("writes a stub per variant, each re-exporting the subpath, with the default line where the declaration has a default", () => {
		expect(read(dir, "types/stub/index.d.mts")).toBe('export * from "@cldmv/uuid-types";\n');
		const both = 'export * from "@cldmv/uuid-types/rng";\nexport { default } from "@cldmv/uuid-types/rng";\n';
		expect(read(dir, "types/stub/lib/rng.d.mts")).toBe(both);
		expect(read(dir, "types/stub/lib/rng-browser.d.mts")).toBe(both);
	});

	it("uses ^<major>.0.0 for the optional peer", () => {
		expect(carved.peerDependencies).toEqual({ "@cldmv/uuid": "^2.0.0" });
		expect(carved.peerDependenciesMeta).toEqual({ "@cldmv/uuid": { optional: true } });
	});
});

describe("types build: .d.ts under types/core (gh-broker)", () => {
	const dir = brokerRepo();
	const result = run(dir, "types", "build", "--no-headers");
	const carved = readJson(dir, "dist-packages/gh-broker-types/package.json");

	it("finds types/core without a dev condition and writes one stub for the shared target", () => {
		expect(result.status, result.stdout).toBe(0);
		expect(readdirSync(path.join(dir, "types/stub"))).toEqual(["index.d.ts"]);
		expect(read(dir, "types/stub/index.d.ts")).toBe('export * from "@cldmv/gh-broker-types";\n');
	});

	it("exports both subpaths, keeps type unset, and uses ^0.<minor>.0 before 1.0.0", () => {
		expect(carved.exports).toEqual({ ".": { types: "./index.d.ts" }, "./core": { types: "./index.d.ts" } });
		expect(carved.types).toBe("./index.d.ts");
		expect(carved.type).toBeUndefined();
		expect(carved.peerDependencies).toEqual({ "@cldmv/gh-broker": "^0.12.0" });
		expect(carved.files).toEqual(["index.d.ts", "tools.d.ts", "README.md", "LICENSE"]);
	});

	it("takes source from the config when set", () => {
		const configured = brokerRepo({ files: { ".configs/types-package.json": { source: "types/core" } } });
		expect(run(configured, "types", "build", "--no-headers").status).toBe(0);
		const missing = brokerRepo({ files: { ".configs/types-package.json": { source: "types/nope" } } });
		const failed = run(missing, "types", "build", "--no-headers");
		expect(failed.status).toBe(1);
		expect(failed.stdout).toContain("`source` folder types/nope/ does not exist");
	});
});

describe("types build: default-export detection", () => {
	it("adds `export { default }` for `export default` and `as default`, and not for a mention in a comment", () => {
		const dir = fixture({
			manifest: {
				name: "@cldmv/defaults",
				version: "3.1.0",
				exports: {
					"./a": { types: "./types/stub/a.d.mts" },
					"./b": { types: "./types/stub/b.d.mts" },
					"./c": { types: "./types/stub/c.d.mts" }
				}
			},
			files: {
				"types/src/a.d.mts": "export default class A {}\n",
				"types/src/b.d.mts": "declare const b: number;\nexport { b as default };\n",
				"types/src/c.d.mts": "/** Not `export default` here. */\nexport declare const c: number;\n"
			}
		});
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		expect(read(dir, "types/stub/a.d.mts")).toContain('export { default } from "@cldmv/defaults-types/a";');
		expect(read(dir, "types/stub/b.d.mts")).toContain('export { default } from "@cldmv/defaults-types/b";');
		expect(read(dir, "types/stub/c.d.mts")).toBe('export * from "@cldmv/defaults-types/c";\n');
	});

	it("adds it for a re-exported default (`export { default } from`), and not for `default as name`", () => {
		const dir = fixture({
			manifest: {
				name: "@cldmv/defaults",
				version: "3.1.0",
				exports: {
					"./d": { types: "./types/stub/d.d.mts" },
					"./e": { types: "./types/stub/e.d.mts" },
					"./f": { types: "./types/stub/f.d.mts" }
				}
			},
			files: {
				"types/src/d.d.mts": 'export { default } from "./impl.mjs";\n',
				"types/src/e.d.mts": 'export { v4, default, type Options } from "./impl.mjs";\n',
				"types/src/f.d.mts": 'export { default as impl } from "./impl.mjs";\n',
				"types/src/impl.d.mts": "export default function impl(): void;\nexport declare function v4(): string;\nexport type Options = {};\n"
			}
		});
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		expect(read(dir, "types/stub/d.d.mts")).toContain('export { default } from "@cldmv/defaults-types/d";');
		expect(read(dir, "types/stub/e.d.mts")).toContain('export { default } from "@cldmv/defaults-types/e";');
		expect(read(dir, "types/stub/f.d.mts")).toBe('export * from "@cldmv/defaults-types/f";\n');
	});
});

describe("types build: targets outside the repository", () => {
	it("refuses an absolute or `..` published target without hanging", () => {
		for (const target of ["/abs/index.d.mts", "../outside/index.d.mts"]) {
			const dir = fixture({
				manifest: { name: "@cldmv/outside", version: "1.0.0", exports: { ".": { types: target } } },
				files: { "types/src/index.d.mts": "export declare const x: number;\n" }
			});
			const result = run(dir, "types", "build", "--no-headers");
			expect(result.status, target).toBe(1);
			expect(result.stdout).toContain(`"${target}" points outside the repository`);
		}
	});

	it("never picks a source folder outside the repository from a dev-condition target", () => {
		const parent = mkdtempSync(path.join(scratch, "parent-"));
		put(parent, "outside/lib/index.d.mts", "export declare const x: number;\n");
		put(parent, "outside/lib/other.d.mts", "export declare const other: number;\n");
		for (const hint of ["../outside/lib/index.d.mts", "/abs/lib/index.d.mts"]) {
			const dir = path.join(parent, `repo-${hint.startsWith("/") ? "abs" : "rel"}`);
			mkdirSync(dir);
			put(dir, "package.json", {
				name: "@cldmv/x",
				version: "1.0.0",
				exports: { ".": { "x-dev": { types: hint }, types: "./types/stub/index.d.mts" } }
			});
			put(dir, "LICENSE", LICENSE_TEXT);
			put(dir, "packaging/x-types/package.json", { name: "@cldmv/x-types" });
			put(dir, "types/src/index.d.mts", "export declare const x: number;\n");
			const result = run(dir, "types", "build", "--no-headers");
			expect(result.status, hint).toBe(0);
			expect(readdirSync(path.join(dir, "dist-packages/x-types")).sort()).toEqual(["LICENSE", "README.md", "index.d.mts", "package.json"]);
		}
	});
});

describe("types build: imports and packages the declarations use", () => {
	it("carries an imports entry that points straight at a declaration file, without a types key", () => {
		const dir = plainRepo({
			fixture: { tools: true },
			files: {
				"types/src/options.d.mts": 'export type Options = import("#opts").Options;\n',
				"typings/opts.d.mts": "export interface Options {\n\tcwd?: string;\n}\n"
			}
		});
		const manifest = readJson(dir, "package.json");
		manifest.imports = { "#opts": "./typings/opts.d.mts" };
		put(dir, "package.json", manifest);
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		const carved = readJson(dir, "dist-packages/lib-process-types/package.json");
		expect(carved.imports).toEqual({ "#opts": "./typings/opts.d.mts" });
		expect(existsSync(path.join(dir, "dist-packages/lib-process-types/typings/opts.d.mts"))).toBe(true);
		const result = run(dir, "types", "check");
		expect(result.status, result.stdout).toBe(0);
	});

	it("makes a package the declarations import a peer, with the root's range, and fails when the root does not depend on it", () => {
		const files = {
			"types/src/options.d.mts":
				'import type { Color } from "fake-color";\nimport type { Stats } from "node:fs";\nexport interface Options {\n\tcolor?: Color;\n\tstats?: Stats;\n}\n'
		};
		const missing = plainRepo({ files });
		const failed = run(missing, "types", "build", "--no-headers");
		expect(failed.status).toBe(1);
		expect(failed.stdout).toContain(
			'options.d.mts imports "fake-color", which @cldmv/lib-process does not list in dependencies or peerDependencies'
		);

		const dir = plainRepo({
			fixture: { tools: true },
			files: {
				...files,
				"node_modules/fake-color/package.json": { name: "fake-color", version: "2.1.0", types: "index.d.ts" },
				"node_modules/fake-color/index.d.ts": "export type Color = string;\n"
			}
		});
		const manifest = readJson(dir, "package.json");
		manifest.dependencies = { "fake-color": "^2.1.0" };
		put(dir, "package.json", manifest);
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		const carved = readJson(dir, "dist-packages/lib-process-types/package.json");
		expect(carved.peerDependencies).toEqual({ "@cldmv/lib-process": "^1.0.0", "fake-color": "^2.1.0" });
		expect(carved.peerDependenciesMeta).toEqual({ "@cldmv/lib-process": { optional: true } });
		const result = run(dir, "types", "check");
		expect(result.status, result.stdout).toBe(0);

		delete carved.peerDependencies["fake-color"];
		put(dir, "dist-packages/lib-process-types/package.json", carved);
		const stale = run(dir, "types", "check");
		expect(stale.status).toBe(1);
		expect(stale.stdout).toContain(
			'imports "fake-color", which dist-packages/lib-process-types/package.json does not list in peerDependencies'
		);
	});
});

describe("types build: the root package must already point at the stubs", () => {
	it("fails with the stub path to use, and writes nothing", () => {
		const dir = plainRepo();
		const manifest = readJson(dir, "package.json");
		manifest.exports["."].types = "./types/src/index.d.mts";
		put(dir, "package.json", manifest);
		const result = run(dir, "types", "build", "--no-headers");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain('exports["."].types: is "./types/src/index.d.mts"');
		expect(result.stdout).toContain('"./types/stub/index.d.mts"');
		expect(result.stdout).toContain("1 problem(s)");
		expect(existsSync(path.join(dir, "dist-packages"))).toBe(false);
		expect(existsSync(path.join(dir, "types/stub"))).toBe(false);
	});

	it("fails when a stubbed target has no real declaration, or has no published types at all", () => {
		const dir = plainRepo();
		rmSync(path.join(dir, "types/src/index.d.mts"));
		const result = run(dir, "types", "build", "--no-headers");
		expect(result.status).toBe(1);
		const none = fixture({ manifest: { name: "@cldmv/none", version: "1.0.0", exports: { ".": "./dist/index.mjs" } } });
		const empty = run(none, "types", "build", "--no-headers");
		expect(empty.status).toBe(1);
		expect(empty.stdout).toContain("has no published types targets");
	});
});

describe("types build: the packaging manifest and LICENSE", () => {
	it("fails when packaging/<pkg>-types/package.json is missing", () => {
		const result = run(plainRepo({ fixture: { packaging: null } }), "types", "build", "--no-headers");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain(
			'packaging/lib-process-types/package.json: missing; it is required and must at least set "name": "@cldmv/lib-process-types"'
		);
	});

	it("fails on the wrong name and on private", () => {
		const wrong = run(plainRepo({ fixture: { packaging: { name: "@cldmv/process-types" } } }), "types", "build", "--no-headers");
		expect(wrong.status).toBe(1);
		expect(wrong.stdout).toContain('"name" must be "@cldmv/lib-process-types"');
		const hidden = run(
			plainRepo({ fixture: { packaging: { name: "@cldmv/lib-process-types", private: true } } }),
			"types",
			"build",
			"--no-headers"
		);
		expect(hidden.status).toBe(1);
		expect(hidden.stdout).toContain('sets "private": true');
	});

	it("takes description and keywords from the packaging manifest", () => {
		const dir = plainRepo({
			fixture: { packaging: { name: "@cldmv/lib-process-types", description: "Types.", keywords: ["process", "types"] } }
		});
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		expect(readJson(dir, "dist-packages/lib-process-types/package.json")).toMatchObject({
			description: "Types.",
			keywords: ["process", "types"]
		});
	});

	it("fails when the root has no LICENSE", () => {
		const dir = plainRepo({ fixture: { license: false } });
		const result = run(dir, "types", "build", "--no-headers");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain("the root has no LICENSE file");
		expect(existsSync(path.join(dir, "dist-packages"))).toBe(false);
	});

	it("uses the provided README instead of generating one", () => {
		const dir = plainRepo({ files: { "packaging/lib-process-types/README.md": "# Hand-written\n" } });
		const result = run(dir, "types", "build", "--no-headers");
		expect(result.stdout).toContain("README.md (from packaging/lib-process-types/README.md)");
		expect(read(dir, "dist-packages/lib-process-types/README.md")).toBe("# Hand-written\n");
	});
});

describe("types build: carve settings", () => {
	it("includeMaps copies the maps and keeps the sourceMappingURL comments", () => {
		const dir = plainRepo({ files: { ".configs/types-package.json": { includeMaps: true } } });
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		expect(read(dir, "dist-packages/lib-process-types/index.d.mts")).toContain("//# sourceMappingURL=index.d.mts.map");
		expect(existsSync(path.join(dir, "dist-packages/lib-process-types/index.d.mts.map"))).toBe(true);
	});

	it("exclude leaves matching files out, and fails when a published target is excluded", () => {
		const dir = plainRepo({
			files: { "types/src/internal/secret.d.mts": "export {};\n", ".configs/types-package.json": { exclude: ["**/internal/**"] } }
		});
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		expect(existsSync(path.join(dir, "dist-packages/lib-process-types/internal"))).toBe(false);
		const excluded = plainRepo({ files: { ".configs/types-package.json": { exclude: ["index.d.mts"] } } });
		const result = run(excluded, "types", "build", "--no-headers");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain('is excluded by "exclude"');
	});

	it("reports unknown keys and wrong types as problems", () => {
		const dir = plainRepo({ files: { ".configs/types-package.json": { includemaps: true, exclude: "x", tsc: { enabled: "no" } } } });
		const result = run(dir, "types", "build", "--no-headers");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain('unknown key "includemaps"');
		expect(result.stdout).toContain("`exclude` must be an array of globs");
		expect(result.stdout).toContain("`tsc.enabled` must be true or false");
	});

	it("a rebuild empties both output folders first", () => {
		const dir = plainRepo();
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		put(dir, "dist-packages/lib-process-types/stale.d.mts", "export {};\n");
		put(dir, "types/stub/stale.d.mts", "export {};\n");
		rmSync(path.join(dir, "types/src/options.d.mts"));
		put(dir, "types/src/index.d.mts", "export declare const x: number;\n");
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		expect(readdirSync(path.join(dir, "dist-packages/lib-process-types")).sort()).toEqual([
			"LICENSE",
			"README.md",
			"index.d.mts",
			"package.json"
		]);
		expect(readdirSync(path.join(dir, "types/stub"))).toEqual(["index.d.mts"]);
	});

	it("never copies types/stub when the source is types/", () => {
		const dir = brokerRepo();
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		const whole = brokerRepo({ files: { ".configs/types-package.json": { source: "types" } } });
		const manifest = readJson(whole, "package.json");
		for (const key of [".", "./core"]) manifest.exports[key].types = "./types/stub/core/index.d.ts";
		manifest.types = "./types/stub/core/index.d.ts";
		put(whole, "package.json", manifest);
		put(whole, "types/stub/old.d.ts", "export {};\n");
		const result = run(whole, "types", "build", "--no-headers");
		expect(result.status, result.stdout).toBe(0);
		expect(existsSync(path.join(whole, "dist-packages/gh-broker-types/stub"))).toBe(false);
		expect(readJson(whole, "dist-packages/gh-broker-types/package.json").exports["."]).toEqual({ types: "./core/index.d.ts" });
	});
});

describe("types build: headers", () => {
	/**
	 * Installs a stand-in fix-headers that records its arguments and working directory.
	 * @param {string} dir - Repository root.
	 * @param {number} code - Exit code it returns.
	 * @returns {void}
	 */
	function fakeFixHeaders(dir, code = 0) {
		const record = path.join(dir, "fix-headers-call.json");
		put(
			dir,
			"node_modules/.bin/fix-headers",
			`#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));\nif (${code}) { console.error("boom"); process.exit(${code}); }\n`
		);
		chmodSync(path.join(dir, "node_modules/.bin/fix-headers"), 0o755);
		put(dir, "node_modules/.bin/package.json", { type: "commonjs" });
		put(dir, ".configs/fix-headers.json", { extends: "@cldmv/configs/fix-headers.json" });
	}

	it("runs the repository's fix-headers over the carved package from the repository root", () => {
		const dir = plainRepo();
		fakeFixHeaders(dir);
		const result = run(dir, "types", "build");
		expect(result.status, result.stdout).toBe(0);
		expect(result.stdout).toContain("ok       fix-headers: ran over dist-packages/lib-process-types");
		const call = readJson(dir, "fix-headers-call.json");
		expect(call.args).toEqual(["--config", ".configs/fix-headers.json", "--input", "dist-packages/lib-process-types"]);
		expect(call.cwd).toBe(dir);
	});

	it("warns and skips when fix-headers is not installed", () => {
		const result = run(plainRepo(), "types", "build");
		expect(result.status).toBe(0);
		expect(result.stdout).toContain("warning  fix-headers: not installed");
		expect(result.stdout).toContain("0 problem(s), 1 warning(s)");
	});

	it("fails when fix-headers fails", () => {
		const dir = plainRepo();
		fakeFixHeaders(dir, 3);
		const result = run(dir, "types", "build");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain("problem  fix-headers: exited 3");
		expect(result.stdout).toContain("boom");
	});
});

describe("types check: resolution", () => {
	it("passes right after a build (tsc opted out), and says so", () => {
		const dir = uuidRepo();
		run(dir, "types", "build", "--no-headers");
		const result = run(dir, "types", "check", "--no-tsc", "--reason", "resolution only");
		expect(result.status, result.stdout).toBe(0);
		expect(result.stdout).toContain("4 published types target(s) point at stubs that re-export 2 subpath(s) of @cldmv/uuid-types");
	});

	it("fails before a build", () => {
		const result = run(plainRepo(), "types", "check", "--no-tsc", "--reason", "x");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain("run `cldmv-configs types build`");
	});

	it("fails when a stub is missing, or re-exports a subpath the carved package does not export", () => {
		const dir = uuidRepo();
		run(dir, "types", "build", "--no-headers");
		rmSync(path.join(dir, "types/stub/lib/rng-browser.d.mts"));
		const missing = run(dir, "types", "check", "--no-tsc", "--reason", "x");
		expect(missing.status).toBe(1);
		expect(missing.stdout).toContain('exports["./rng"].browser.types: types/stub/lib/rng-browser.d.mts does not exist');
		run(dir, "types", "build", "--no-headers");
		const carvedFile = path.join(dir, "dist-packages/uuid-types/package.json");
		const carved = JSON.parse(readFileSync(carvedFile, "utf8"));
		delete carved.exports["./rng"];
		writeFileSync(carvedFile, JSON.stringify(carved));
		const unexported = run(dir, "types", "check", "--no-tsc", "--reason", "x");
		expect(unexported.status).toBe(1);
		expect(unexported.stdout).toContain(
			're-exports "@cldmv/uuid-types/rng", but dist-packages/uuid-types/package.json has no "./rng" export'
		);
	});

	it("fails on an unmapped #import, a missing relative import, and a stale version", () => {
		const dir = plainRepo({
			files: { "types/src/options.d.mts": 'export type Options = import("#missing").Options;\nexport type { Gone } from "./gone.mjs";\n' }
		});
		const built = run(dir, "types", "build", "--no-headers");
		expect(built.status).toBe(0);
		expect(built.stdout).toContain("warning  #missing: used in options.d.mts");
		const manifest = readJson(dir, "package.json");
		manifest.version = "1.5.0";
		put(dir, "package.json", manifest);
		const result = run(dir, "types", "check", "--no-tsc", "--reason", "x");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain('uses "#missing", which dist-packages/lib-process-types/package.json imports does not map');
		expect(result.stdout).toContain('imports "./gone.mjs", which does not resolve inside dist-packages/lib-process-types');
		expect(result.stdout).toContain('"version" 1.4.2 does not match the root\'s 1.5.0; rebuild');
	});
});

describe("types check: tsc consumer check", () => {
	it("type-checks a plain package under nodenext and bundler", () => {
		const dir = plainRepo({ fixture: { tools: true } });
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		const result = run(dir, "types", "check");
		expect(result.status, result.stdout).toBe(0);
		expect(result.stdout).toContain("ok       tsc nodenext with @types/node: the consumer type-checks (1 subpath(s))");
		expect(result.stdout).toContain("ok       tsc bundler with @types/node: the consumer type-checks");
		expect(existsSync(path.join(dir, "tmp"))).toBe(false);
	});

	it("lets a Node package's declarations use Node's types under bundler resolution", () => {
		const dir = plainRepo({
			fixture: { tools: true },
			files: {
				"types/src/index.d.mts":
					"export declare function alive(pid: number): Promise<boolean>;\nexport declare const stream: NodeJS.ReadableStream;\n"
			}
		});
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		const result = run(dir, "types", "check");
		expect(result.status, result.stdout).toBe(0);
		expect(result.stdout).toContain("ok       tsc bundler with @types/node");
	});

	it("type-checks conditional exports, the #imports map and default exports (uuid)", () => {
		const dir = uuidRepo({ fixture: { tools: true } });
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		const result = run(dir, "types", "check");
		expect(result.status, result.stdout).toBe(0);
		expect(result.stdout).toContain("(2 subpath(s))");
		// A browser condition means the declarations promise to work without Node's globals, so that run leaves @types/node out.
		expect(result.stdout).toContain("ok       tsc bundler (browser) without @types/node");
	});

	it("fails a browser-conditioned package whose browser declarations need Node's types", () => {
		const dir = uuidRepo({
			fixture: { tools: true },
			files: { "types/src/lib/rng-browser.d.mts": "declare function rng(): Buffer;\nexport { rng as default };\n" }
		});
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		const result = run(dir, "types", "check");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain("problem  tsc bundler (browser) without @types/node");
	});

	it("fails when the declarations do not type-check, and leaves no temporary project behind", () => {
		const dir = brokerRepo({ fixture: { tools: true }, files: { "types/core/tools.d.ts": "export declare const tools: Missing;\n" } });
		mkdirSync(path.join(dir, "tmp"));
		put(dir, "tmp/keep.txt", "mine\n");
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		const tmp = fakeTmp();
		const result = runEnv(dir, { TMPDIR: tmp, TMP: tmp, TEMP: tmp }, "types", "check");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain("the consumer does not type-check");
		expect(result.stdout).toContain("TS2304");
		// The temporary project went in the (stand-in) system temp folder, and is gone after the failing check.
		expect(checkProjects(tmp)).toEqual([]);
		expect(readdirSync(path.join(dir, "tmp"))).toEqual(["keep.txt"]);
	});

	it.skipIf(process.platform === "win32")("removes the temporary project when the check is stopped by SIGTERM", async () => {
		const dir = uuidRepo({ fixture: { tools: true } });
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		const tmp = fakeTmp();
		const child = start(dir, { TMPDIR: tmp }, "types", "check");
		const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
		let seen = false;
		for (let i = 0; i < 1500 && child.exitCode === null && child.signalCode === null; i += 1) {
			if (checkProjects(tmp).length > 0) {
				seen = true;
				child.kill("SIGTERM");
				break;
			}
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		const outcome = await exited;
		expect(seen, "the check never created its temporary project").toBe(true);
		expect(outcome).toEqual({ code: null, signal: "SIGTERM" });
		expect(checkProjects(tmp)).toEqual([]);
	});

	it("fails when a stub promises a default export the declaration lacks", () => {
		const dir = plainRepo({ fixture: { tools: true } });
		run(dir, "types", "build", "--no-headers");
		writeFileSync(
			path.join(dir, "types/stub/index.d.mts"),
			'export * from "@cldmv/lib-process-types";\nexport { default } from "@cldmv/lib-process-types";\n'
		);
		const result = run(dir, "types", "check");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain("problem  tsc nodenext");
	});

	it("fails clearly when the repository has no typescript", () => {
		const dir = plainRepo();
		run(dir, "types", "build", "--no-headers");
		const result = run(dir, "types", "check");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain("the consumer check needs the repository's own typescript");
	});

	it("is skipped while resolution problems remain", () => {
		const dir = plainRepo({ fixture: { tools: true } });
		run(dir, "types", "build", "--no-headers");
		rmSync(path.join(dir, "types/stub/index.d.mts"));
		const result = run(dir, "types", "check");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain("skipped  tsc: fix the problems above first");
	});

	it("fails when the root package's files would not publish the stubs", () => {
		const dir = plainRepo({ fixture: { tools: true } });
		const manifest = readJson(dir, "package.json");
		manifest.files = ["dist/", "types/src/"];
		put(dir, "package.json", manifest);
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		const result = run(dir, "types", "check");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain('the root package would not publish types/stub/index.d.mts; add types/stub/ to "files"');
	});

	it("type-checks a CommonJS consumer when a require types leaf exists (gh-broker)", () => {
		const dir = brokerRepo({ fixture: { tools: true } });
		expect(run(dir, "types", "build", "--no-headers").status).toBe(0);
		const result = run(dir, "types", "check");
		expect(result.status, result.stdout).toBe(0);
		expect(result.stdout).toContain("ESM and CommonJS consumers");
	});

	it("runs a check per extra condition on a types leaf", () => {
		const dir = plainRepo({
			fixture: { tools: true },
			files: { "types/src/deno.d.mts": "export declare function spawn(command: string): Promise<number>;\n" }
		});
		const manifest = readJson(dir, "package.json");
		manifest.exports["."] = {
			"lib-process-dev": manifest.exports["."]["lib-process-dev"],
			deno: { types: "./types/stub/deno.d.mts" },
			types: "./types/stub/index.d.mts",
			import: "./dist/index.mjs"
		};
		put(dir, "package.json", manifest);
		expect(run(dir, "types", "build", "--no-headers").status, "build").toBe(0);
		const result = run(dir, "types", "check");
		expect(result.status, result.stdout).toBe(0);
		expect(result.stdout).toContain('ok       tsc nodenext with the "deno" condition');
	});
});

describe("types check: the tsc opt-out needs a reason", () => {
	it("--no-tsc without --reason, or with an empty one, is a usage error", () => {
		const dir = plainRepo();
		run(dir, "types", "build", "--no-headers");
		expect(run(dir, "types", "check", "--no-tsc").status).toBe(2);
		expect(run(dir, "types", "check", "--no-tsc", "--reason", "  ").status).toBe(2);
		expect(run(dir, "types", "check", "--reason", "why").status).toBe(2);
		expect(run(dir, "types", "check", "--no-tsc").stderr).toContain("--no-tsc needs --reason");
	});

	it("--no-tsc --reason prints the reason and skips tsc", () => {
		const dir = plainRepo();
		run(dir, "types", "build", "--no-headers");
		const result = run(dir, "types", "check", "--no-tsc", "--reason=declarations are ESLint's own");
		expect(result.status, result.stdout).toBe(0);
		expect(result.stdout).toContain("note     tsc: skipped with --no-tsc: declarations are ESLint's own");
		expect(result.stdout).not.toContain("typescript");
	});

	it("the config opt-out prints its reason on every run, and fails without one", () => {
		const dir = plainRepo({ files: { ".configs/types-package.json": { tsc: { enabled: false, reason: "nothing of ours to consume" } } } });
		run(dir, "types", "build", "--no-headers");
		for (let index = 0; index < 2; index += 1) {
			const result = run(dir, "types", "check");
			expect(result.status).toBe(0);
			expect(result.stdout).toContain("note     tsc: skipped by .configs/types-package.json: nothing of ours to consume");
		}
		const bare = plainRepo({ files: { ".configs/types-package.json": { tsc: { enabled: false } } } });
		run(bare, "types", "build", "--no-headers");
		const result = run(bare, "types", "check");
		expect(result.status).toBe(1);
		expect(result.stdout).toContain("`tsc.enabled` is false without a `reason`");
		const blank = plainRepo({ files: { ".configs/types-package.json": { tsc: { enabled: false, reason: " " } } } });
		run(blank, "types", "build", "--no-headers");
		expect(run(blank, "types", "check").status).toBe(1);
	});
});
