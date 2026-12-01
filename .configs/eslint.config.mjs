/**
 *
 *	@Project: @cldmv/configs
 *	@Filename: .configs/eslint.config.mjs
 *	@Date: 2026-09-28T22:52:39-07:00 (1790661159)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-28T22:40:48-08:00 (1795934448)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

import base from "../eslint.config.mjs";
import cldmv from "../eslint-plugin.mjs";

export default [...base, cldmv.configs.recommended];
