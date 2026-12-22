/**
 *
 *	@Project: @cldmv/configs
 *	@Filename: tests/eslint-markdown-autolink.test.vitest.mjs
 *	@Date: 2026-12-12T06:09:03-08:00 (1797084543)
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
 * @fileoverview The Markdown block lints bare URLs and emails inside square brackets instead of crashing (#81).
 */
import { ESLint } from "eslint";
import markdown from "@eslint/markdown";
import { describe, expect, it } from "vitest";
import base from "@cldmv/configs/eslint.config.mjs";

/**
 * Lints Markdown with the shared config only.
 * @param {string} text - Markdown source.
 * @returns {Promise<Array<[string | null, number, number]>>} Rule id, line and column of each message.
 */
async function lint(text) {
	const eslint = new ESLint({ cwd: process.cwd(), overrideConfigFile: true, overrideConfig: base });
	const [result] = await eslint.lintText(text, { filePath: "links.md" });
	return result.messages.map((message) => [message.ruleId, message.line, message.column]);
}

/**
 * Parses Markdown with the shared config's language.
 * @param {string} body - Markdown source.
 * @returns {any} The syntax tree.
 */
const parse = (body) => markdown.languages.gfm.parse({ body, path: "links.md" }, { languageOptions: {} }).ast;

describe("bare links inside square brackets", () => {
	it.each([
		["a URL", "See [https://example.com] now."],
		["a www address", "See [www.example.com] now."],
		["an email", "Mail [a@example.com] now."],
		["a URL in a list item", "- [https://example.com]"],
		["a URL in emphasis", "See *[https://example.com] now* and `code`."],
		["a URL in a table", "| a | b |\n| --- | --- |\n| [https://example.com] | c |"],
		["two URLs around code", "See [https://example.com] `x` [https://example.net] now."]
	])("lints %s without crashing", async (_, text) => {
		expect(await lint(`# Links\n\n${text}\n`)).toEqual([]);
	});

	it("reports a reversed link to a URL at its place", async () => {
		expect(await lint("# Links\n\nSee (docs)[https://example.com/a] now.\n")).toEqual([["markdown/no-reversed-media-syntax", 3, 5]]);
	});

	it("still reports other problems in the same file", async () => {
		expect(await lint("# Links\n\nSee [https://example.com] now.\n\n# Second\n")).toEqual([["markdown/no-multiple-h1", 5, 1]]);
	});
});

describe("the syntax tree", () => {
	it("gets its text back between positioned neighbours", () => {
		const text = "`a` [https://example.com] `b`";
		const { children } = parse(text).children[0];
		expect(children.map((node) => node.type)).toEqual(["inlineCode", "text", "inlineCode"]);
		expect(children[1].value).toBe(" [https://example.com] ");
		expect(text.slice(children[1].position.start.offset, children[1].position.end.offset)).toBe(children[1].value);
	});

	it("keeps an ordinary bare URL as a link", () => {
		expect(parse("See https://example.com now.").children[0].children.map((node) => node.type)).toEqual(["text", "link", "text"]);
	});

	it("is the plugin's own language object, so a repository can register the plugin too", async () => {
		const own = { files: ["**/*.md"], plugins: { markdown } };
		const eslint = new ESLint({ cwd: process.cwd(), overrideConfigFile: true, overrideConfig: [...base, own] });
		const [result] = await eslint.lintText("# Links\n\nSee [https://example.com] now.\n", { filePath: "links.md" });
		expect(result.messages).toEqual([]);
	});
});
