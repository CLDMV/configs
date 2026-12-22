/**
 *
 *	@Project: @cldmv/configs
 *	@Filename: tests/eslint-plugin.test.vitest.mjs
 *	@Date: 2026-12-01T06:40:17-08:00 (1796136017)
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
 * @fileoverview eslint-plugin.mjs ships the fleet's custom rules, and
 * no-regex-in-tomatchobject flags a RegExp in a toMatchObject expected value
 * (CLDMV/configs#65).
 */
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import base from "@cldmv/configs/eslint.config.mjs";
import cldmv from "@cldmv/configs/eslint-plugin.mjs";
import { pkg } from "./helpers/package.mjs";

const RULE = "cldmv/no-regex-in-tomatchobject";

/**
 * Lints source text with the base plus the recommended block.
 * @param {string} text - Source to lint.
 * @param {string} [filePath] - Virtual file path, which decides the matching blocks.
 * @returns {Promise<import("eslint").Linter.LintMessage[]>} The rule's messages.
 */
async function lint(text, filePath = "tests/sample.test.vitest.mjs") {
	const eslint = new ESLint({ cwd: process.cwd(), overrideConfigFile: true, overrideConfig: [...base, cldmv.configs.recommended] });
	const [result] = await eslint.lintText(text, { filePath });
	return result.messages.filter((message) => message.ruleId === RULE || message.fatal);
}

/**
 * Counts the rule's reports for one test body.
 * @param {string} body - Statements placed inside an async test.
 * @returns {Promise<number>} The number of reports.
 */
const reports = async (body) => (await lint(`import { expect, it } from "vitest";\nit("x", async () => {\n${body}\n});\n`)).length;

describe("eslint-plugin.mjs", () => {
	it("names itself after the package and carries its version", () => {
		expect(cldmv.meta).toEqual({ name: `${pkg.name}/eslint-plugin`, version: pkg.version });
	});

	it("exposes the rule and a recommended block for test files", () => {
		expect(Object.keys(cldmv.rules)).toEqual(["no-regex-in-tomatchobject"]);
		expect(cldmv.configs.recommended).toEqual({
			name: "cldmv/recommended",
			files: ["tests/**/*.{js,mjs,cjs}", "**/*.test.vitest.mjs"],
			plugins: { cldmv },
			rules: { [RULE]: "error" }
		});
	});

	it("applies only to test files", async () => {
		const text = 'import { expect } from "vitest";\nexpect(1).toMatchObject({ a: /x/ });\n';
		expect(await lint(text, "tests/helpers/check.mjs")).toHaveLength(1);
		expect(await lint(text, "src/feature.test.vitest.mjs")).toHaveLength(1);
		expect(await lint(text, "src/index.mjs")).toHaveLength(0);
	});

	it("explains the fix in its message", async () => {
		const [message] = await lint('import { expect } from "vitest";\nexpect(1).toMatchObject({ a: /x/ });\n');
		expect(message.message).toBe("toMatchObject ignores a RegExp here; use expect.stringMatching(/…/) instead.");
		expect(message.severity).toBe(2);
	});
});

describe("no-regex-in-tomatchobject", () => {
	it.each([
		["a regex property value", "expect(v).toMatchObject({ message: /x/ });"],
		["a regex array element", "expect(v).toMatchObject({ list: [/x/] });"],
		["a top-level regex array", "expect(v).toMatchObject([/x/]);"],
		["new RegExp", 'expect(v).toMatchObject({ m: new RegExp("x") });'],
		["RegExp called", 'expect(v).toMatchObject({ m: RegExp("x") });'],
		["globalThis.RegExp", 'expect(v).toMatchObject({ m: new globalThis.RegExp("x") });'],
		["a ternary branch", "expect(v).toMatchObject({ m: v ? /x/ : 'y' });"],
		["a ternary alternate", "expect(v).toMatchObject({ m: v ? 'y' : /x/ });"],
		["a logical operand", "expect(v).toMatchObject({ m: v ?? /x/ });"],
		["a logical left operand", "expect(v).toMatchObject({ m: /x/ || v });"],
		["the last item of a sequence", "let t; expect(v).toMatchObject({ m: (t = 1, /x/) });"],
		["the right side of an assignment", "let t; expect(v).toMatchObject({ m: (t = /x/) });"],
		["an awaited regex", "expect(v).toMatchObject({ m: await /x/ });"],
		["a const initialised with a regex", "const re = /x/; expect(v).toMatchObject({ m: re });"],
		["a const in an outer scope", "const re = /x/; { const other = 1; expect(other).toMatchObject({ m: re }); }"],
		["an object spread", "expect(v).toMatchObject({ ...{ m: /x/ } });"],
		["an array spread", "expect(v).toMatchObject([...[/x/]]);"],
		["a nested object", "expect(v).toMatchObject({ a: { b: [{ c: /x/ }] } });"],
		["a string-literal computed key", 'expect(v)["toMatchObject"]({ m: /x/ });'],
		["a rejects chain", "await expect(p).rejects.toMatchObject({ message: /x/ });"],
		["a not chain", "expect(v).not.toMatchObject({ m: /x/ });"]
	])("flags %s", async (_label, body) => {
		expect(await reports(`const v = {}; const p = Promise.resolve(v);\n${body}`)).toBe(1);
	});

	it.each([
		["expect.stringMatching", "expect(v).toMatchObject({ m: expect.stringMatching(/x/) });"],
		["objectContaining", "expect(v).toMatchObject(expect.objectContaining({ m: 'x' }));"],
		["arrayContaining with a regex", "expect(v).toMatchObject({ l: expect.arrayContaining([expect.stringMatching(/x/)]) });"],
		["a regex in expect()", "expect(/x/).toMatchObject({});"],
		["toMatch with a regex", "expect('x').toMatch(/x/);"],
		["toEqual with a regex", "expect(v).toEqual({ m: /x/ });"],
		["a plain value", "expect(v).toMatchObject({ m: 'x', n: 1, o: [1, , 2] });"],
		["a non-literal expected value", "const e = { m: /x/ }; expect(v).toMatchObject(e);"],
		["a let", "let re = /x/; expect(v).toMatchObject({ m: re });"],
		["a function parameter", "const f = (re) => expect(v).toMatchObject({ m: re }); f(/x/);"],
		["a const alias of another const", "const re = /x/; const a = re; expect(v).toMatchObject({ m: a });"],
		["an undeclared global", "expect(v).toMatchObject({ m: undefinedThing });"],
		["a computed member RegExp", 'expect(v).toMatchObject({ m: new globalThis["RegExp"]("x") });'],
		["another constructor", 'expect(v).toMatchObject({ m: new Date("x"), n: String("y") });'],
		["a computed non-literal key", 'const k = "toMatchObject"; expect(v)[k]({ m: /x/ });'],
		["a bare call", "const toMatchObject = () => {}; toMatchObject({ m: /x/ });"],
		["a non-regex conditional", "expect(v).toMatchObject({ m: v ? 1 : 2, n: v && 1, o: (1, 2), p: await 1 });"]
	])("ignores %s", async (_label, body) => {
		expect(await reports(`const v = {};\n${body}`)).toBe(0);
	});
});
