/**
 *
 *	@Project: @cldmv/configs
 *	@Filename: eslint-rules/no-regex-in-tomatchobject.mjs
 *	@Date: 2026-12-01T06:39:31-08:00 (1796135971)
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
 * no-regex-in-tomatchobject (CLDMV/configs#65)
 *
 * vitest's toMatchObject treats a RegExp in the expected value as matching anything,
 * whether it is a property value or an array element, so `toMatchObject({ message: /x/ })`,
 * `toMatchObject({ list: [/x/] })` and `toMatchObject([/x/])` check nothing. This includes
 * rejects/resolves/not chains. Use expect.stringMatching(/x/) or a separate .toMatch(/x/).
 *
 * The rule walks only the expected-value literal passed to toMatchObject (including
 * `["toMatchObject"]`): object property values, array elements, and spread object/array
 * literals. It stops at nested calls, so expect.stringMatching / objectContaining /
 * arrayContaining (which compare a RegExp correctly) are never flagged, and neither is the
 * expect(...) argument.
 *
 * Flagged: a regex literal; RegExp(...) or new RegExp(...), also as globalThis.RegExp; a
 * ternary or logical (?? || &&) expression with a regex operand; the last item of a sequence;
 * the right side of an assignment; an awaited regex; and an identifier whose `const`
 * initialiser is directly one of those (not another identifier).
 *
 * Not caught (blind spots):
 * - a regex held in a let/var, a function parameter, an import, an object member
 *   (`opts.re`), a const alias of another const (`const a = re`), or a const destructure
 *   (`const { d } = { d: /x/ }`), or one returned from a call;
 * - an expected value that is not a literal (`toMatchObject(expected)`);
 * - toMatchObject reached through an alias, a computed non-literal key (`expect(x)[m](...)`)
 *   or a template-literal key.
 */
const isRegExp = (node, scope) => {
	if (node.type === "Literal" && node.regex) return true;
	if (node.type === "NewExpression" || node.type === "CallExpression") {
		const c = node.callee;
		return (
			(c.type === "Identifier" && c.name === "RegExp") || (c.type === "MemberExpression" && !c.computed && c.property.name === "RegExp")
		);
	}
	if (node.type === "ConditionalExpression") return isRegExp(node.consequent, scope) || isRegExp(node.alternate, scope);
	if (node.type === "LogicalExpression") return isRegExp(node.left, scope) || isRegExp(node.right, scope);
	if (node.type === "SequenceExpression") return isRegExp(node.expressions.at(-1), scope);
	if (node.type === "AssignmentExpression") return isRegExp(node.right, scope);
	if (node.type === "AwaitExpression") return isRegExp(node.argument, scope);
	if (node.type === "Identifier" && scope) {
		for (let s = scope; s; s = s.upper) {
			const v = s.set.get(node.name);
			if (!v) continue;
			const def = v.defs[0];
			return !!(def && def.type === "Variable" && def.parent.kind === "const" && def.node.init && isRegExp(def.node.init, null));
		}
	}
	return false;
};

export default {
	meta: {
		type: "problem",
		docs: { description: "Disallow a RegExp in the expected value of toMatchObject, which vitest ignores" },
		schema: [],
		messages: { regex: "toMatchObject ignores a RegExp here; use expect.stringMatching(/…/) instead." }
	},
	create(context) {
		const check = (node, scope) => {
			if (!node) return;
			if (isRegExp(node, scope)) return context.report({ node, messageId: "regex" });
			if (node.type === "ObjectExpression") {
				for (const p of node.properties) check(p.type === "Property" ? p.value : p.argument, scope);
			} else if (node.type === "ArrayExpression") {
				for (const e of node.elements) check(e && e.type === "SpreadElement" ? e.argument : e, scope);
			}
		};
		return {
			CallExpression(node) {
				const c = node.callee;
				if (c.type !== "MemberExpression") return;
				const name = c.computed ? c.property.type === "Literal" && c.property.value : c.property.name;
				if (name !== "toMatchObject") return;
				const scope = context.sourceCode.getScope(node);
				for (const arg of node.arguments) check(arg, scope);
			}
		};
	}
};
