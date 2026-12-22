// Built-ins and syntax newer than the browsers the widget supports (chrome90, firefox90, safari15: TARGETS). esbuild
// turns new syntax into old for them but adds no missing methods, so one of these in the code throws there. build.mjs
// checks the bundles it writes (dependencies included) and test/compat.test.ts the sources; src/compat.ts has small
// functions in their place. Each with the first version of the three that has it.
//
// The check reads the code's syntax tree (ESLint's parser), so strings (but for a lookbehind) and comments do not count,
// and it finds:
// - syntax newer than ES2020 (ES_VERSION), the newest all three read: the bundles are parsed as ES2020, so what esbuild
//   leaves as written (a class static block, a regular expression with modifiers or a group name used twice) fails;
// - a method by its name on any object, read with a dot or a string key, where it is called or lent (`a.at(-1)`,
//   `a["at"](-1)`, `a.at?.(-1)`, `Array.prototype.findLast.call(a, f)`), or read off a built-in (`Object.hasOwn`,
//   `Array.prototype.at`); a plain value read (`range.at + 1`) is a field of ours. A few static ones count only on
//   their own object (`AbortSignal.timeout`), also reached through the global object (`globalThis.AbortSignal.timeout`);
// - the same names taken out of a built-in (`const { hasOwn } = Object`, `const { timeout } = AbortSignal`), or out
//   of any value when what is taken is called (`const { at } = xs; at.call(xs, -1)`);
// - a global by its name, called or not (`const c = structuredClone`, `new window.TextDecoderStream()`);
// - a built-in kept in a constant first (`const P = Array.prototype; P.findLast.call(xs, f)`);
// - regular expressions with lookbehind, the `v` flag or other syntax newer than ES2020, as literals or `RegExp(…)`
//   with written-out strings; in a pattern put together (`new RegExp(A.source + B)`), modifiers in any of its written-out
//   parts;
// - `(?<=` or `(?<!` in any string or template, whatever is done with it: it may reach a regular expression by a way the
//   check does not follow (a field, a join, a helper's argument, `s.match("…")`).
// A use the code checks for first is not one: `typeof X`, `"m" in O`, `O.m ? … : …`, `O.m || (O.m = …)` and the
// branch they guard (`typeof X === "function" ? X(v) : …`, `if (!O.m) return …; O.m(…)`), and a polyfill assigning it.
// Out of its reach: a name put together at run time (`a[name]`), a method taken off a value first (`const f = a.at`,
// unless `f` is called), and anything else newer that is not listed here.
// ALLOW takes a name the check should leave alone everywhere ({ name: "with", kind: "method" }): our own method sharing
// a built-in's name. It is matched by name and kind, not by the text around it, so it holds in the sources and in the
// minified bundles alike; it gives up the check of that built-in, so rename the method where you can.
//
// unsupportedApis adds eslint-plugin-compat on the same browsers (BROWSERS): MDN's and caniuse's data for the Web APIs
// (TextDecoderStream, BroadcastChannel, navigator.locks…) and the ES ones the lists here do not name. It finds globals
// and members read off them, not a method on any value; the lists above do that.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Linter } from "eslint";
import compatPlugin from "eslint-plugin-compat";

export const TARGETS = ["es2020", "chrome90", "firefox90", "safari15"];
/** The newest syntax every one of TARGETS reads: the bundles are parsed as this. */
export const ES_VERSION = 2020;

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
/** Globals flagged by their name, also read off the global object (`window.TextDecoderStream`). */
const GLOBALS = {
  structuredClone: METHODS.structuredClone,
  TextDecoderStream: ["TextDecoderStream", "Chrome 71, Firefox 105, Safari 14.1"],
  TextEncoderStream: ["TextEncoderStream", "Chrome 71, Firefox 105, Safari 14.1"],
};
/** Objects whose members a destructuring may take (`const { hasOwn } = Object`), also their prototypes. */
const OWNERS = new Set(["Object", "Array", "String", "Map", "Promise", "AbortSignal", "Intl", "crypto", "HTMLDialogElement"]);
/** Names of the global object. */
const GLOBAL_OBJECTS = ["globalThis", "window", "self"];
const LOOKBEHIND = ["regular expression lookbehind", "Chrome 62, Firefox 78, Safari 16.4"];
/** `(?i:…)`, `(?-s:…)`: a group with flags of its own. */
const MODIFIERS = /\(\?(?:[ims]+(?:-[ims]*)?|-[ims]+):/;
const V_FLAG = ["regular expression v flag", "Chrome 112, Firefox 116, Safari 17"];
const NEWER = `newer than ES${ES_VERSION}, which Safari 15 and Firefox 90 parse`;
const KINDS = ["method", "static", "global"];
/** The member names worth a closer look (the rest are passed over at once: a bundle has many). */
const NAMES = new Set([...Object.keys(METHODS), ...Object.keys(GLOBALS), ...Object.keys(STATIC).map((k) => k.split(".").pop())]);

/** Names of our own that share one above, left alone everywhere: { name: "with", kind: "method" } (kinds: KINDS). */
export const ALLOW = [];

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** A key written out: a name after a dot, a string or a template without expressions in brackets; else null. */
const keyOf = (node) => {
  const k = node.computed ? node.property : null;
  if (!k) return node.property.type === "Identifier" ? node.property.name : null;
  if (k.type === "Literal" && typeof k.value === "string") return k.value;
  if (k.type === "TemplateLiteral" && !k.expressions.length) return k.quasis[0].value.cooked;
  return null;
};
const staticString = (n) => (n?.type === "Literal" && typeof n.value === "string" ? n.value : n?.type === "TemplateLiteral" && !n.expressions.length ? n.quasis[0].value.cooked : null);
/** `Object`, `Array.prototype`, the global object itself (""): whether a destructuring of it takes built-ins. */
const isOwner = (path) => path === "" || (path !== null && (OWNERS.has(path) || (path.endsWith(".prototype") && OWNERS.has(path.slice(0, -10)))));

/** A string's pattern as a regular expression literal's (`/` and line breaks escaped). */
const literalPattern = (p) => {
  if (!p) return "(?:)";
  let out = "";
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    const next = p[i + 1] ?? "";
    if (c === "\\") out += "\\" + (next === "\n" ? "n" : next === "\r" ? "r" : next), i++;
    else out += c === "/" ? "\\/" : c === "\n" ? "\\n" : c === "\r" ? "\\r" : c === "\u2028" ? "\\u2028" : c === "\u2029" ? "\\u2029" : c;
  }
  return out;
};
/** Why ES_VERSION cannot read the regular expression `/source/flags` (the d flag aside: every target has it), or null. */
const regexCache = new Map();
const newerRegex = (source, flags) => {
  const key = `/${source}/${flags}`;
  if (!regexCache.has(key)) {
    const unknown = [...flags].filter((f) => !"dgimsuy".includes(f));
    const fatal = unknown.length
      ? { message: `flag ${unknown.join("")}` }
      : new Linter().verify(`/${source}/${flags.replace("d", "")};`, [{ languageOptions: { ecmaVersion: ES_VERSION, sourceType: "script" } }]).find((m) => m.fatal);
    regexCache.set(key, fatal ? fatal.message.replace(/^Parsing error: /, "") : null);
  }
  return regexCache.get(key);
};

const RULE = {
  meta: { schema: [{ type: "array" }, {}] },
  create(context) {
    const allow = context.options[0] ?? [];
    // Parsed as ES_VERSION: its regular expression literals are known to be readable.
    const readable = context.options[1] !== "latest";
    const report = (node, [name, since], kind, key) => context.report({ node, message: JSON.stringify({ name, since, kind, key }) });
    const variableOf = (id) => {
      for (let s = context.sourceCode.getScope(id); s; s = s.upper) if (s.set.has(id.name)) return s.set.get(id.name);
      return null;
    };
    /**
     * What an expression names, as a path from the global object: "Array.prototype", "AbortSignal", "" for the global
     * object itself, through `globalThis.`/`window.`/`self.` and constants (`const P = Array.prototype`); else null.
     */
    const pathOf = (node, depth = 0) => {
      if (!node || depth > 8) return null;
      if (node.type === "ChainExpression") return pathOf(node.expression, depth + 1);
      if (node.type === "MemberExpression") {
        const k = keyOf(node);
        const o = k === null ? null : pathOf(node.object, depth + 1);
        return o === null ? null : o ? `${o}.${k}` : k;
      }
      if (node.type !== "Identifier") return null;
      const v = variableOf(node);
      // Not declared in the code (or one of the parser's built-ins): a global.
      if (!v || !v.defs.length) return GLOBAL_OBJECTS.includes(node.name) ? "" : node.name;
      const writes = v.references.filter((r) => r.isWrite());
      const w = writes.length === 1 ? writes[0] : null;
      const p = w?.identifier.parent;
      const plain = (p?.type === "VariableDeclarator" && p.id === w.identifier) || (p?.type === "AssignmentExpression" && p.left === w.identifier);
      return plain && w.writeExpr ? pathOf(w.writeExpr, depth + 1) : null;
    };
    /** `node` called or lent where it stands: `a.at(…)`, `a.at.call(…)`. */
    const calls = (node, p) =>
      ((p.type === "CallExpression" || p.type === "NewExpression") && p.callee === node) ||
      (p.type === "MemberExpression" && p.object === node && ["call", "apply", "bind"].includes(keyOf(p)));
    /** The variable `id` declares is called or lent somewhere. */
    const calledVia = (id) => !!variableOf(id)?.references.some((r) => r.identifier !== id && calls(r.identifier, r.identifier.parent));
    /** Kept in a variable that is called or lent (`const f = a.at; f(…)`; esbuild writes `a.at?.(…)` that way). */
    const calledLater = (node, p) => {
      const id = p.type === "AssignmentExpression" && p.right === node ? p.left : p.type === "VariableDeclarator" && p.init === node ? p.id : null;
      return id?.type === "Identifier" && calledVia(id);
    };
    /**
     * Read only to see whether it is there (`typeof X`, `!O.m`, `O.m ? …`, `O.m || …`, `O.m !== undefined`), or
     * assigned (a polyfill). A global read any other way throws where it is missing, so only `typeof` checks one.
     */
    const isCheck = (node) => {
      const n = node.parent.type === "ChainExpression" ? node.parent : node;
      const p = n.parent;
      if ((p.type === "UnaryExpression" && p.operator === "typeof") || (p.type === "AssignmentExpression" && p.left === n)) return true;
      if (node.type !== "MemberExpression") return false;
      return (
        (p.type === "UnaryExpression" && p.operator === "!") ||
        (p.type === "BinaryExpression" && ["==", "!=", "===", "!=="].includes(p.operator)) ||
        (p.type === "LogicalExpression" && p.left === n) ||
        (["IfStatement", "ConditionalExpression", "WhileStatement", "DoWhileStatement", "ForStatement"].includes(p.type) && p.test === n)
      );
    };
    const strip = (n) => (n.type === "ChainExpression" ? n.expression : n);
    /** What a missing built-in compares equal to: `undefined` (also `void 0`), and `null` only with `==` and `!=`. */
    const missing = (n, loose) => (loose && n.type === "Literal" && n.value === null) || (n.type === "Identifier" && n.name === "undefined") || (n.type === "UnaryExpression" && n.operator === "void");
    /**
     * What a check for this use looks like: `O.m` or `"m" in O` on the same receiver as the use (as the code writes it;
     * minifying keeps one name for one value in an expression), or on a prototype, for a method; the full name (owner and
     * member, or the global) for a static or a global. `atom.typed(n)`: what `typeof n` may check.
     */
    const atomFor = (node, kind, key) => {
      const name = key.split(".").pop();
      const text = (n) => context.sourceCode.getText(n);
      const receiver = kind === "method" && node.type === "MemberExpression" ? text(node.object) : null;
      const owns = (o) => {
        if (kind === "method") return (receiver !== null && text(o) === receiver) || !!pathOf(o)?.endsWith(".prototype");
        const path = pathOf(o);
        return path !== null && (path ? `${path}.${name}` : name) === key;
      };
      const member = (n) => n.type === "MemberExpression" && keyOf(n) === name && owns(n.object);
      const atom = (n) => member(n) || (n.type === "BinaryExpression" && n.operator === "in" && staticString(n.left) === name && owns(n.right));
      atom.typed = (n) => member(strip(n)) || (kind === "global" && n.type === "Identifier" && pathOf(n) === key);
      return atom;
    };
    /** Whether `t` being true means the checked thing is there (1), missing (-1), or neither is sure (0). */
    const polarity = (t, atom) => {
      t = strip(t);
      if (atom(t)) return 1;
      if (t.type === "UnaryExpression") return t.operator === "!" ? -polarity(t.argument, atom) : 0;
      if (t.type === "SequenceExpression") return polarity(t.expressions[t.expressions.length - 1], atom);
      if (t.type === "LogicalExpression") {
        const sides = [polarity(t.left, atom), polarity(t.right, atom)];
        // `a && b` true: both are; `a || b` false: neither is.
        if (t.operator === "&&") return sides.includes(1) ? 1 : 0;
        if (t.operator === "||") return sides.includes(-1) ? -1 : 0;
        return 0;
      }
      if (t.type !== "BinaryExpression") return 0;
      // esbuild writes `typeof X === "undefined"` as `typeof X > "u"`, and `!==` as `typeof X < "u"`.
      if ((t.operator === ">" || t.operator === "<") && staticString(t.right) === "u" && t.left.type === "UnaryExpression" && t.left.operator === "typeof" && atom.typed(t.left.argument)) return t.operator === "<" ? 1 : -1;
      if ((t.operator === ">" || t.operator === "<") && staticString(t.left) === "u" && t.right.type === "UnaryExpression" && t.right.operator === "typeof" && atom.typed(t.right.argument)) return t.operator === ">" ? 1 : -1;
      if (!["==", "!=", "===", "!=="].includes(t.operator)) return 0;
      const not = t.operator.startsWith("!");
      const loose = t.operator.length === 2;
      for (const [a, b] of [[t.left, t.right], [t.right, t.left]]) {
        const s = staticString(b);
        // `typeof X === "function"` (there), `typeof X === "undefined"` (missing), and their `!==`.
        if (a.type === "UnaryExpression" && a.operator === "typeof" && s !== null && atom.typed(a.argument)) return (s !== "undefined") !== not ? 1 : -1;
        // `O.m === undefined` (missing), `O.m != null` (there); `O.m !== null` says nothing: a missing one is undefined.
        if (atom(strip(a)) && missing(b, loose)) return not ? 1 : -1;
      }
      return 0;
    };
    const exits = (s) => !!s && (s.type === "ReturnStatement" || s.type === "ThrowStatement" || (s.type === "BlockStatement" && exits(s.body[s.body.length - 1])));
    /**
     * Runs only where the thing is there: the branch of `if` or `? :` its check opens (the first for `O.m`, the second
     * for `!O.m`), the right of `check && …` or `!check || …`, or after `if (!check) return` (or `if (check) … else return`).
     * A function declaration is not after anything: it is hoisted, so it may be called before the exit.
     */
    const guarded = (node, atom) => {
      for (let c = node, a = node.parent; a; c = a, a = a.parent) {
        if ((a.type === "IfStatement" || a.type === "ConditionalExpression") && c !== a.test) {
          const p = polarity(a.test, atom);
          if ((c === a.consequent && p > 0) || (c === a.alternate && p < 0)) return true;
        }
        if (a.type === "LogicalExpression" && c === a.right) {
          const p = polarity(a.left, atom);
          if ((a.operator === "&&" && p > 0) || (a.operator === "||" && p < 0)) return true;
        }
        const body = c.type === "FunctionDeclaration" ? [] : a.type === "BlockStatement" || a.type === "Program" || a.type === "StaticBlock" ? a.body : a.type === "SwitchCase" ? a.consequent : [];
        const before = body.slice(0, Math.max(0, body.indexOf(c)));
        const leaves = (s) => s.type === "IfStatement" && ((exits(s.consequent) && polarity(s.test, atom) < 0) || (exits(s.alternate) && polarity(s.test, atom) > 0));
        if (before.some(leaves)) return true;
      }
      return false;
    };
    /** A use of a listed built-in, unless allowed, a check, or guarded by a check of the same thing. */
    const use = (node, kind, key, what) => {
      if (allow.some((a) => a.kind === kind && a.name === key)) return;
      if (isCheck(node) || guarded(node, atomFor(node, kind, key))) return;
      report(node, what, kind, key);
    };
    /** A lookbehind in a text: a regular expression literal's, or any string's (found once, where the text is written). */
    const lookbehind = (node, ...texts) => texts.some((t) => /\(\?<[=!]/.test(t ?? "")) && report(node, LOOKBEHIND, "syntax", "lookbehind");
    const regex = (node, pattern, flags, literal) => {
      if (flags.includes("v")) return report(node, V_FLAG, "syntax", "v");
      if (literal && readable) return;
      const why = newerRegex(literal ? pattern : literalPattern(pattern), flags);
      if (why) report(node, [`regular expression ${NEWER} (${why})`, "-"], "syntax", "regex");
    };
    /**
     * The texts written out in a pattern put together: `A.source + B`, a template, String.raw, `c ? a : b`, a constant
     * that holds one. What is known only at run time is left out (a literal's `.source` is checked as that literal).
     */
    const written = (n, depth = 0) => {
      if (!n || depth > 8) return [];
      const text = staticString(n);
      if (text !== null) return [text];
      const inside = (...nodes) => nodes.flatMap((x) => written(x, depth + 1));
      if (n.type === "BinaryExpression" && n.operator === "+") return inside(n.left, n.right);
      if (n.type === "LogicalExpression") return inside(n.left, n.right);
      if (n.type === "ConditionalExpression") return inside(n.consequent, n.alternate);
      if (n.type === "TemplateLiteral") return [...n.quasis.map((q) => q.value.cooked ?? ""), ...inside(...n.expressions)];
      if (n.type === "TaggedTemplateExpression" && n.tag.type === "MemberExpression" && keyOf(n.tag) === "raw")
        return [...n.quasi.quasis.map((q) => q.value.raw), ...inside(...n.quasi.expressions)];
      if (n.type !== "Identifier") return [];
      const writes = variableOf(n)?.references.filter((r) => r.isWrite()) ?? [];
      return writes.length === 1 ? inside(writes[0].writeExpr) : [];
    };
    /** `const { hasOwn } = Object`, `const { timeout } = AbortSignal`, `const { Intl: { Segmenter } } = window`. */
    const pattern = (id, owner) => {
      if (id?.type === "AssignmentPattern") id = id.left;
      if (id?.type !== "ObjectPattern") return;
      for (const p of id.properties) {
        if (p.type !== "Property") continue;
        const k = p.computed ? staticString(p.key) : p.key.type === "Identifier" ? p.key.name : staticString(p.key);
        if (k === null) continue;
        const path = owner === null ? null : owner ? `${owner}.${k}` : k;
        const bound = p.value.type === "AssignmentPattern" ? p.value.left : p.value;
        if (path !== null && own(STATIC, path)) use(p, "static", path, STATIC[path]);
        else if (owner === "" && own(GLOBALS, k)) use(p, "global", k, GLOBALS[k]);
        else if (own(METHODS, k) && (isOwner(owner) || (bound.type === "Identifier" && calledVia(bound)))) use(p, "method", k, METHODS[k]);
        pattern(p.value, path);
      }
    };
    const isRegExp = (c) => (c.type === "Identifier" && c.name === "RegExp") || (c.type === "MemberExpression" && keyOf(c) === "RegExp");
    return {
      MemberExpression(node) {
        const k = keyOf(node);
        if (!k || !NAMES.has(k)) return;
        const owner = pathOf(node.object);
        const path = owner === null ? null : owner ? `${owner}.${k}` : k;
        if (path !== null && own(STATIC, path)) return use(node, "static", path, STATIC[path]);
        if (owner === "" && own(GLOBALS, k)) return use(node, "global", k, GLOBALS[k]);
        if (!own(METHODS, k)) return;
        const p = node.parent;
        if (calls(node, p) || isOwner(owner) || calledLater(node, p)) use(node, "method", k, METHODS[k]);
      },
      VariableDeclarator: (node) => node.id.type === "ObjectPattern" && pattern(node.id, node.init ? pathOf(node.init) : null),
      AssignmentExpression: (node) => node.left.type === "ObjectPattern" && pattern(node.left, pathOf(node.right)),
      Literal(node) {
        lookbehind(node, node.regex ? node.regex.pattern : typeof node.value === "string" ? node.value : "");
        if (node.regex) regex(node, node.regex.pattern, node.regex.flags, true);
      },
      // As read by a template and as String.raw reads it.
      TemplateElement: (node) => void lookbehind(node, node.value.cooked, node.value.raw),
      "NewExpression, CallExpression"(node) {
        if (!isRegExp(node.callee)) return;
        const [p, f] = node.arguments;
        const whole = staticString(p);
        regex(node, whole ?? "", staticString(f) ?? "", false);
        if (whole !== null) return;
        if (written(p).some((t) => MODIFIERS.test(t))) report(node, [`regular expression ${NEWER} (modifiers)`, "-"], "syntax", "regex");
      },
      "Program:exit"(node) {
        for (const ref of context.sourceCode.getScope(node).through) {
          const g = ref.identifier.name;
          if (own(GLOBALS, g)) use(ref.identifier, "global", g, GLOBALS[g]);
        }
      },
    };
  },
};

/**
 * Each use of something newer in `code` (JavaScript, as esbuild writes it): its name, line, the browsers that first
 * have it, and its kind and key (what ALLOW would take). The code is parsed as `ecmaVersion` (ES_VERSION; the sources
 * pass "latest", as esbuild lowers their syntax): newer syntax is one finding, and code it cannot read at all is one
 * too, so nothing passes unread. `allow`: as ALLOW.
 */
export function newerApis(code, { allow = ALLOW, ecmaVersion = ES_VERSION } = {}) {
  for (const a of allow) {
    if (typeof a?.name !== "string" || !KINDS.includes(a.kind)) throw new TypeError(`compat.mjs: an allowed name is { name, kind } with kind ${KINDS.join(", ")}: ${JSON.stringify(a)}`);
  }
  const lint = (version, sourceType) =>
    new Linter().verify(code, [
      {
        languageOptions: { ecmaVersion: version, sourceType },
        // A comment in the code cannot switch the check off.
        linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "off" },
        plugins: { compat: { rules: { newer: RULE } } },
        rules: { "compat/newer": ["error", allow, version] },
      },
    ]);
  /** As a module, else as a script (the bundles are scripts): the messages, or the first failure of each. */
  const read = (version) => {
    const failed = {};
    for (const sourceType of ["module", "script"]) {
      const messages = lint(version, sourceType);
      const fatal = messages.find((m) => m.fatal);
      if (!fatal) return { messages, sourceType };
      failed[sourceType] = fatal;
    }
    return { failed };
  };
  const found = (messages) => messages.map((m) => ({ ...JSON.parse(m.message), line: m.line, column: m.column }));
  const old = ecmaVersion === "latest" ? null : read(ecmaVersion);
  if (old?.messages) return found(old.messages);
  const latest = read("latest");
  if (!latest.messages) {
    const f = latest.failed.script;
    return [{ name: `unreadable code (${f.message})`, since: "-", kind: "syntax", key: "unreadable", line: f.line, column: f.column }];
  }
  const out = found(latest.messages);
  const f = old?.failed[latest.sourceType];
  // A regular expression ES_VERSION cannot read is found above, by itself and with its line: the parse stopped there.
  if (f && !(/Invalid regular expression/.test(f.message) && out.some((x) => x.kind === "syntax"))) {
    out.push({ name: `syntax ${NEWER} (${f.message.replace(/^Parsing error: /, "")})`, since: "-", kind: "syntax", key: "es", line: f.line, column: f.column });
  }
  return out;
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
  // chat/message-view.ts: `typeof ClipboardItem !== "function"`, else the plain-text copy.
  "ClipboardItem",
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

/** Every script under `dir` (dist/) as shipped, read back from the disk: [its name, its code], each code once. */
export function shippedScripts(dir) {
  const names = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => /\.[cm]?js$/.test(f));
  // assistant.js is assistant.<hash>.js under a fixed name.
  const byCode = new Map(names.sort().map((f) => [readFileSync(join(dir, f), "utf8"), f.replaceAll("\\", "/")]));
  if (!byCode.size) throw new Error(`compat.mjs: no script to check in ${dir}`);
  return [...byCode].map(([code, name]) => [name, code]);
}

/**
 * What the scripts under `dir` use that one of TARGETS or BROWSERS lacks, one line per file and kind. Read from the
 * folder and not from a list of the build's outputs: a file the build learns to write is checked from its first day.
 */
export function shippedProblems(dir) {
  return shippedScripts(dir).flatMap(([name, code]) => {
    const newer = [...new Set(newerApis(code).map((f) => `${f.name} (${f.since})`))];
    const lacking = [...new Set(unsupportedApis(code).map((f) => f.name))];
    return [
      ...(newer.length ? [`${name} uses ${newer.join(", ")}: older than that throws (src/compat.ts)`] : []),
      ...(lacking.length ? [`${name}: ${lacking.join("; ")} (eslint-plugin-compat; check for it first and list it in compat.mjs's CHECKED)`] : []),
    ];
  });
}
