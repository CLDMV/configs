/**
 *
 *	@Project: @cldmv/configs
 *	@Filename: tests/vitest-config-dist-target.test.vitest.mjs
 *	@Date: 2026-12-07T00:00:00-08:00 (1796630400)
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
 * @fileoverview devCondition() applies no condition when CLDMV_TEST_TARGET is "dist".
 */
import { afterEach, describe, expect, it } from "vitest";
import { devCondition } from "@cldmv/configs/vitest.config.mjs";

describe("devCondition() with CLDMV_TEST_TARGET", () => {
	const saved = process.env.CLDMV_TEST_TARGET;
	afterEach(() => {
		if (saved === undefined) delete process.env.CLDMV_TEST_TARGET;
		else process.env.CLDMV_TEST_TARGET = saved;
	});

	it("applies the condition when unset", () => {
		delete process.env.CLDMV_TEST_TARGET;
		const config = devCondition("pkg-dev");
		expect(config.test.execArgv).toEqual(["--conditions=pkg-dev"]);
		expect(config.resolve.conditions[0]).toBe("pkg-dev");
		expect(config.ssr.resolve.conditions[0]).toBe("pkg-dev");
	});

	it('applies no condition when "dist"', () => {
		process.env.CLDMV_TEST_TARGET = "dist";
		const config = devCondition("pkg-dev");
		expect(config.test?.execArgv).toBeUndefined();
		expect(config.resolve?.conditions).toBeUndefined();
		expect(config.ssr?.resolve?.conditions).toBeUndefined();
		expect(JSON.stringify(config)).not.toContain("pkg-dev");
	});

	it('does not need a name or package.json when "dist"', () => {
		process.env.CLDMV_TEST_TARGET = "dist";
		expect(() => devCondition({ root: "/nonexistent-dir" })).not.toThrow();
	});

	it('applies the condition for another value such as "src"', () => {
		process.env.CLDMV_TEST_TARGET = "src";
		const config = devCondition("pkg-dev");
		expect(config.test.execArgv).toEqual(["--conditions=pkg-dev"]);
		expect(config.resolve.conditions[0]).toBe("pkg-dev");
		expect(config.ssr.resolve.conditions[0]).toBe("pkg-dev");
	});
});
