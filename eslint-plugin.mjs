/**
 *
 *	@Project: @cldmv/configs
 *	@Filename: eslint-plugin.mjs
 *	@Date: 2026-12-01T06:39:47-08:00 (1796135987)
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

import { createRequire } from "node:module";
import noRegexInToMatchObject from "./eslint-rules/no-regex-in-tomatchobject.mjs";

const { name, version } = createRequire(import.meta.url)("./package.json");

/** The test files the recommended block applies to. */
const TEST_FILES = ["tests/**/*.{js,mjs,cjs}", "**/*.test.vitest.mjs"];

/**
 * CLDMV's ESLint plugin: the fleet's custom rules, under the `cldmv/` prefix.
 *
 * `configs.recommended` turns every rule on for test files, so adopting it is one import and one spread:
 * `import cldmv from "@cldmv/configs/eslint-plugin.mjs"; export default [...base, cldmv.configs.recommended];`
 * For other test globs, spread the block and replace its `files`:
 * `{ ...cldmv.configs.recommended, files: ["spec/**\/*.mjs"] }`.
 *
 * @type {import("eslint").ESLint.Plugin & { configs: { recommended: import("eslint").Linter.Config } }}
 */
const plugin = {
	meta: { name: `${name}/eslint-plugin`, version },
	rules: { "no-regex-in-tomatchobject": noRegexInToMatchObject },
	configs: {}
};

plugin.configs.recommended = {
	name: "cldmv/recommended",
	files: TEST_FILES,
	plugins: { cldmv: plugin },
	rules: { "cldmv/no-regex-in-tomatchobject": "error" }
};

export default plugin;
