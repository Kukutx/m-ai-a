// Built-ins and syntax newer than the browsers the widget supports (chrome90, firefox90, safari15: TARGETS). esbuild
// turns new syntax into old for them but adds no missing methods, so one of these in the code throws there. build.mjs
// checks the bundles it writes (dependencies included) and test/compat.test.ts the sources; src/compat.ts has small
// functions in their place. Each with the first version of the three that has it.
//
// The check reads the code's syntax tree (ESLint's parser), so strings and comments do not count, and it finds:
// - a method by its name on any object, read with a dot or a string key, where it is called or lent (`a.at(-1)`,
//   `a["at"](-1)`, `a.at?.(-1)`, `Array.prototype.findLast.call(a, f)`), or read off a built-in (`Object.hasOwn`,
//   `Array.prototype.at`); a plain value read (`range.at + 1`) is a field of ours. A few static ones count only on
//   their own object (`AbortSignal.timeout`);
// - the same names taken out of Object, Array.prototype and the like (`const { hasOwn } = Object`);
// - a global by its name, called or not (`const c = structuredClone`);
// - regular expressions with lookbehind or the `v` flag, as literals or `RegExp(…)` with written-out strings.
// Out of its reach: a name put together at run time (`a[name]`), a method taken off a value first (`const f = a.at`),
// and anything else newer that is not listed here.
// ALLOW takes a method of our own that shares a name (`list.with(x)` written out), so the rest stays checked.
//
// unsupportedApis adds eslint-plugin-compat on the same browsers (BROWSERS): MDN's and caniuse's data for the Web APIs
// (TextDecoderStream, BroadcastChannel, navigator.locks…) and the ES ones the lists here do not name. It finds globals
// and members read off them, not a method on any value; the lists above do that.
import { Linter } from "eslint";
import compatPlugin from "eslint-plugin-compat";

export const TARGETS = ["es2020", "chrome90", "firefox90", "safari15"];

/** Methods flagged on any object: name, what it is, the first versions that have it. */
const METHODS = {
  at: ["Array/String .at()", "Chrome 92, Safari 15.4"],
  hasOwn: ["Object.hasOwn()", "Chrome 93, Firefox 92, Safari 15.4"],
  findLast: ["Array .findLast()", "Chrome 97, Firefox 104, Safari 15.4"],
  findLastIndex: ["Array .findLastIndex()", "Chrome 97, Firefox 104, Safari 15.4"],
  toSorted: ["Array .toSorted()", "Chrome 110, Firefox 115, Safari 16"],
  toReversed: ["Array .toReversed()", "Chrome 110, Firefox 115, Safari 16"],
  toSpliced: ["Array .toSpliced()", "Chrome 110, Firefox 115, Safari 16"],
  with: ["Array .with()", "Chrome 110, Firefox 115, Safari 16"],
  groupBy: ["Object.groupBy() / Map.groupBy()", "Chrome 117, Firefox 119, Safari 17.4"],
  structuredClone: ["structuredClone()", "Chrome 98, Firefox 94, Safari 15.4"],
  randomUUID: ["crypto.randomUUID()", "Chrome 92, Firefox 95, Safari 15.4"],
  withResolvers: ["Promise.withResolvers()", "Chrome 119, Firefox 121, Safari 17.4"],
  fromAsync: ["Array.fromAsync()", "Chrome 121, Firefox 115, Safari 16.4"],
  isWellFormed: ["String .isWellFormed()", "Chrome 111, Firefox 119, Safari 16.4"],
  toWellFormed: ["String .toWellFormed()", "Chrome 111, Firefox 119, Safari 16.4"],
  showModal: ["dialog .showModal()", "Chrome 37, Firefox 98, Safari 15.4"],
};
/** Static members flagged only on their own object (their names are common elsewhere). */
const STATIC = {
  "AbortSignal.timeout": ["AbortSignal.timeout()", "Chrome 103, Firefox 100, Safari 16"],
  "AbortSignal.any": ["AbortSignal.any()", "Chrome 116, Firefox 124, Safari 17.4"],
  "Intl.Segmenter": ["Intl.Segmenter", "Chrome 87, Firefox 125, Safari 14.1"],
};
/** Globals flagged by their name. */
const GLOBALS = { structuredClone: METHODS.structuredClone };
/** Objects whose members a destructuring may take (`const { hasOwn } = Object`, `= Array.prototype`). */
const OWNERS = new Set(["Object", "Array", "String", "Map", "Promise", "AbortSignal", "Intl", "crypto", "globalThis", "window", "self", "HTMLDialogElement"]);
const LOOKBEHIND = ["regular expression lookbehind", "Chrome 62, Firefox 78, Safari 16.4"];
const V_FLAG = ["regular expression v flag", "Chrome 112, Firefox 116, Safari 17"];

/** Our own methods that share a name with one above, as written in the code (`list.with`). */
export const ALLOW = [];

/** A key written out: a name after a dot, a string or a template without expressions in brackets; else null. */
const keyOf = (node) => {
  const k = node.computed ? node.property : null;
  if (!k) return node.property.type === "Identifier" ? node.property.name : null;
  if (k.type === "Literal" && typeof k.value === "string") return k.value;
  if (k.type === "TemplateLiteral" && !k.expressions.length) return k.quasis[0].value.cooked;
  return null;
};
const staticString = (n) => (n?.type === "Literal" && typeof n.value === "string" ? n.value : n?.type === "TemplateLiteral" && !n.expressions.length ? n.quasis[0].value.cooked : null);
/** `Object`, `Array.prototype`, `globalThis.Object`: whether a destructuring of it takes built-ins. */
const isOwner = (n) =>
  (n?.type === "Identifier" && OWNERS.has(n.name)) || (n?.type === "MemberExpression" && (keyOf(n) === "prototype" || ["globalThis", "window", "self"].includes(n.object.name)) && isOwner(n.object));

const RULE = {
  meta: { schema: [{ type: "array" }] },
  create(context) {
    const allow = new Set(context.options[0] ?? []);
    const report = (node, [name, since]) => context.report({ node, message: JSON.stringify({ name, since }) });
    const regex = (node, pattern, flags) => {
      if (/\(\?<[=!]/.test(pattern)) report(node, LOOKBEHIND);
      if (flags?.includes("v")) report(node, V_FLAG);
    };
    const pattern = (id, init) => {
      if (id?.type !== "ObjectPattern" || !isOwner(init)) return;
      for (const p of id.properties) {
        const k = p.type === "Property" ? (p.computed ? staticString(p.key) : p.key.type === "Identifier" ? p.key.name : staticString(p.key)) : null;
        if (k && Object.prototype.hasOwnProperty.call(METHODS, k)) report(p, METHODS[k]);
      }
    };
    /** `node` called or lent where it stands: `a.at(…)`, `a.at.call(…)`. */
    const calls = (node, p) =>
      ((p.type === "CallExpression" || p.type === "NewExpression") && p.callee === node) ||
      (p.type === "MemberExpression" && p.object === node && ["call", "apply", "bind"].includes(keyOf(p)));
    /** Kept in a variable that is called or lent (`const f = a.at; f(…)`; esbuild writes `a.at?.(…)` that way). */
    const calledLater = (node, p) => {
      const id = p.type === "AssignmentExpression" && p.right === node ? p.left : p.type === "VariableDeclarator" && p.init === node ? p.id : null;
      if (id?.type !== "Identifier") return false;
      const scope = context.sourceCode.getScope(node);
      let variable = null;
      for (let s = scope; s && !variable; s = s.upper) variable = s.set.get(id.name) ?? null;
      return !!variable?.references.some((r) => r.identifier !== id && calls(r.identifier, r.identifier.parent));
    };
    const isRegExp = (c) => (c.type === "Identifier" && c.name === "RegExp") || (c.type === "MemberExpression" && keyOf(c) === "RegExp");
    return {
      MemberExpression(node) {
        const k = keyOf(node);
        if (!k) return;
        const owner = node.object.type === "Identifier" ? node.object.name : null;
        if (owner && STATIC[`${owner}.${k}`]) return report(node, STATIC[`${owner}.${k}`]);
        if (!Object.prototype.hasOwnProperty.call(METHODS, k) || allow.has(context.sourceCode.getText(node))) return;
        const p = node.parent;
        if (calls(node, p) || isOwner(node.object) || calledLater(node, p)) report(node, METHODS[k]);
      },
      VariableDeclarator: (node) => pattern(node.id, node.init),
      AssignmentExpression: (node) => pattern(node.left, node.right),
      Literal(node) {
        if (node.regex) regex(node, node.regex.pattern, node.regex.flags);
      },
      "NewExpression, CallExpression"(node) {
        if (!isRegExp(node.callee)) return;
        const [p, f] = node.arguments;
        regex(node, staticString(p) ?? "", staticString(f) ?? "");
      },
      "Program:exit"(node) {
        for (const ref of context.sourceCode.getScope(node).through) {
          const g = ref.identifier.name;
          if (Object.prototype.hasOwnProperty.call(GLOBALS, g)) report(ref.identifier, GLOBALS[g]);
        }
      },
    };
  },
};

/**
 * Each use of something newer in `code` (JavaScript, as esbuild writes it): its name, line and the browsers that first
 * have it. Code it cannot read is one finding too, so nothing passes unread.
 */
export function newerApis(code, allow = ALLOW) {
  const run = (sourceType) =>
    new Linter().verify(code, [
      {
        languageOptions: { ecmaVersion: "latest", sourceType },
        plugins: { compat: { rules: { newer: RULE } } },
        rules: { "compat/newer": ["error", allow] },
      },
    ]);
  let messages = run("module");
  if (messages.some((m) => m.fatal)) messages = run("script");
  return messages.map((m) => (m.fatal ? { name: `unreadable code (${m.message})`, line: m.line, since: "-" } : { ...JSON.parse(m.message), line: m.line, column: m.column }));
}

/** The same browsers as browserslist queries, for eslint-plugin-compat. */
export const BROWSERS = ["chrome >= 90", "firefox >= 90", "safari >= 15", "ios_saf >= 15"];

/**
 * Web APIs the code uses only where the browser has them, each checked first and with a way on without it: they are
 * eslint-plugin-compat's `polyfills`, so a new use of one is not flagged and must be checked the same way.
 */
export const CHECKED = [
  // tab-probe.ts: `typeof BroadcastChannel === "function"`, else no probe and the question is asked.
  "BroadcastChannel",
  // chat/controller.ts: `navigator.locks?.request(…)` and `!navigator.locks`, else the page's tools run at once.
  "navigator.locks",
];

/**
 * Each use in `code` (JavaScript) of a Web or ES API that one of BROWSERS lacks, as eslint-plugin-compat reports it:
 * its message (the API and the browsers without it), line and column. Code it cannot read is one finding too.
 */
export function unsupportedApis(code, checked = CHECKED) {
  return new Linter()
    .verify(code, [
      {
        languageOptions: { ecmaVersion: "latest", sourceType: "module" },
        plugins: { compat: compatPlugin },
        settings: { browsers: BROWSERS, polyfills: checked, lintAllEsApis: true },
        rules: { "compat/compat": "error" },
      },
    ])
    .map((m) => ({ name: m.fatal ? `unreadable code (${m.message})` : m.message, line: m.line, column: m.column }));
}
