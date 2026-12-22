/**
 *
 *	@Project: @cldmv/configs
 *	@Filename: .configs/vitest.config.mjs
 *	@Date: 2026-09-28T21:22:58-07:00 (1790655778)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-21T19:36:52-08:00 (1797910612)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *	@License: Apache-2.0 (see LICENSE)
 *
 */

import { defineConfig, mergeConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import path from "node:path";
import base from "../vitest.config.mjs";

// Anchor the project root to the package directory so include/exclude work no
// matter what cwd vitest is invoked from.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export default mergeConfig(
	base,
	defineConfig({
		root,
		test: {
			exclude: ["node_modules"],
			testTimeout: 30000,
			reporters: ["dot"],
			coverage: {
				// The package ships config modules and data files only, so coverage
				// has little of the package's own to measure. The suite validates the
				// shipped files directly (parse, option names, exports, pack contents).
				include: ["*.mjs", "eslint-rules/*.mjs"],
				exclude: ["tests/**", ".configs/**", ".githooks/**"]
			}
		}
	})
);
