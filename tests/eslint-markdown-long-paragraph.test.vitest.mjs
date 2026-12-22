/**
 *
 *	@Project: @cldmv/configs
 *	@Filename: tests/eslint-markdown-long-paragraph.test.vitest.mjs
 *	@Date: 2026-12-12T06:03:30-08:00 (1797084210)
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
 * @fileoverview The Markdown block lints a long paragraph with nested parentheses in normal time (#70).
 */
import { ESLint } from "eslint";
import { expect, it } from "vitest";
import base from "@cldmv/configs/eslint.config.mjs";

/**
 * Lints Markdown with the shared config only.
 * @param {string} text - Markdown source.
 * @returns {Promise<Array<string | null>>} The rule ids reported, in order.
 */
async function ruleIds(text) {
	const eslint = new ESLint({ cwd: process.cwd(), overrideConfigFile: true, overrideConfig: base });
	const [result] = await eslint.lintText(text, { filePath: "long.md" });
	return result.messages.map((message) => message.ruleId);
}

// @eslint/markdown 8 doubled its time with each pair after a nested one, so 30 pairs took minutes.
it("lints one nested pair of parentheses followed by many pairs without hanging", { timeout: 10_000 }, async () => {
	const pairs = Array.from({ length: 30 }, (_, index) => `Then a clause (pair ${index}) follows.`).join(" ");
	expect(await ruleIds(`# Long\n\nOne (outer (inner) pair) starts the paragraph. ${pairs}\n`)).toEqual([]);
});

it("still reports a link written with its brackets reversed", async () => {
	expect(await ruleIds("# Reversed\n\nSee (the docs)[./docs.md] first.\n")).toEqual(["markdown/no-reversed-media-syntax"]);
});
