/**
 * Every confirmation of the classic console that fills values into its text goes through ask(tx(template), …values):
 * its question is then found in the template before a name, a title or a list fills it, so a value's own «?» or «. »
 * never cuts the title (lib/words.js askParts). A source scan of static/admin: tx() with values, or a template string
 * with values, in a confirmation's message fails here. The message is followed to where it is written: through a
 * const, a local function's result, either branch of a choice, and a function's parameter to every call of that
 * function in the console (an argument, an array's first item for `confirmAction(...args)`, an object's property for
 * `texts.ask`, a parameter's default), and an element's `data-*` value to everywhere it is set (`data-uncopied`). A
 * message it cannot follow fails too, so a new way of passing one is checked, not skipped.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const admin = fileURLToPath(new URL("../static/admin/", import.meta.url));
// The parser eslint uses (a dependency of the repository's eslint, resolved from there).
const fromRoot = createRequire(fileURLToPath(new URL("../../../package.json", import.meta.url)));
const espreePath = createRequire(fromRoot.resolve("eslint")).resolve("espree");

type Node = { type: string; loc?: { start: { line: number } }; [key: string]: unknown };
const isNode = (v: unknown): v is Node => !!v && typeof (v as Node).type === "string";
const children = (n: Node): Node[] =>
  Object.entries(n)
    .filter(([k]) => k !== "loc" && k !== "range")
    .flatMap(([, v]) => (Array.isArray(v) ? v.filter(isNode) : isNode(v) ? [v] : []));
const callee = (n: Node) => (n.type === "CallExpression" && (n.callee as Node).type === "Identifier" ? ((n.callee as Node).name as string) : null);
const isFunction = (n: Node) => n.type === "ArrowFunctionExpression" || n.type === "FunctionExpression" || n.type === "FunctionDeclaration";
const keyName = (p: Node) => {
  const k = p.key as Node;
  return k.type === "Identifier" ? (k.name as string) : k.type === "Literal" ? String(k.value) : null;
};

/** A file: what its names stand for (const/let values and function bodies, in any scope: stricter). */
type File = { file: string; named: Map<string, Node[]> };
/** The functions around a place, innermost last, with the name a call uses for each (or null). */
type Scope = { node: Node; name: string | null }[];
type Site = { at: File; node: Node; scope: Scope };
/** How to read the message out of a value: an array's item or an object's property, outermost first. */
type Path = (string | number)[];

function scanConsole(sources: { file: string; ast: Node }[]) {
  const calls = new Map<string, Site[]>();
  const confirms: Site[] = [];
  const asks: Site[] = [];
  // Values given to an element's data-* (`el.dataset.key = v`, `h(…, { "data-key": v })`), by dataset key.
  const datasets = new Map<string, (Site & { value: Node })[]>();
  const camel = (attr: string) => attr.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  for (const { file, ast } of sources) {
    const at: File = { file, named: new Map() };
    const add = (name: string, n: Node) => at.named.set(name, [...(at.named.get(name) ?? []), n]);
    const walk = (n: Node, scope: Scope, name: string | null = null) => {
      if (n.type === "VariableDeclarator" && (n.id as Node).type === "Identifier" && n.init) {
        const id = (n.id as Node).name as string;
        add(id, n.init as Node);
        walk(n.init as Node, scope, id);
        return;
      }
      if (n.type === "FunctionDeclaration" && n.id) add((n.id as Node).name as string, n.body as Node);
      if (isFunction(n)) scope = [...scope, { node: n, name: n.type === "FunctionDeclaration" && n.id ? ((n.id as Node).name as string) : name }];
      const c = callee(n);
      if (c) calls.set(c, [...(calls.get(c) ?? []), { at, node: n, scope }]);
      const set = (key: string, value: Node) => datasets.set(key, [...(datasets.get(key) ?? []), { at, node: n, scope, value }]);
      const left = n.left as Node | undefined;
      if (n.type === "AssignmentExpression" && left?.type === "MemberExpression" && !left.computed && ((left.object as Node).property as Node | undefined)?.name === "dataset")
        set((left.property as Node).name as string, n.right as Node);
      if (n.type === "Property" && keyName(n)?.startsWith("data-")) set(camel(keyName(n)!), n.value as Node);
      if (c === "confirmAction" && isNode((n.arguments as Node[])[0])) confirms.push({ at, node: n, scope });
      if (c === "ask") asks.push({ at, node: n, scope });
      for (const child of children(n)) walk(child, scope);
    };
    walk(ast, []);
  }

  const problems: string[] = [];
  const at = (where: string, n: Node, f: File, what: string) => problems.push(`${where}: ${what} (${f.file}:${n.loc!.start.line})`);
  /** Values filled in anywhere in `n`: tx() with values or a template string with values; ask() fills its own. */
  const scan = (n: Node, f: File, where: string) => {
    const name = callee(n);
    if (name === "ask") return scan((n.arguments as Node[])[0]!, f, where);
    if (name === "tx" && (n.arguments as Node[]).length > 1) at(where, n, f, "tx() with values");
    if (n.type === "TemplateLiteral" && (n.expressions as Node[]).length) at(where, n, f, "a template string with values");
    // A function written inside the message is not the message.
    if (n.type === "ArrowFunctionExpression" || n.type === "FunctionExpression") return;
    for (const c of children(n)) scan(c, f, where);
  };
  /** Where `name` is a parameter of a function around the place: the function's name, the argument, how to read it. */
  const parameter = (name: string, scope: Scope) => {
    for (const fn of [...scope].reverse()) {
      const params = fn.node.params as Node[];
      for (let i = 0; i < params.length; i++) {
        const whole = params[i]!;
        const p = whole.type === "AssignmentPattern" ? (whole.left as Node) : whole;
        if (p.type === "Identifier" && p.name === name) return { fn, index: i, path: [] as Path, fallback: whole.type === "AssignmentPattern" ? (whole.right as Node) : null };
        if (p.type === "ObjectPattern")
          for (const prop of p.properties as Node[]) {
            const v = prop.type === "Property" ? (prop.value as Node) : null;
            const id = v?.type === "AssignmentPattern" ? (v.left as Node) : v;
            if (id?.type === "Identifier" && id.name === name)
              return { fn, index: i, path: [keyName(prop)!] as Path, fallback: v?.type === "AssignmentPattern" ? (v.right as Node) : null };
          }
      }
    }
    return null;
  };
  /** A confirmation's message, read out of `n` by `path`, followed to where it is written. */
  const message = (n: Node, f: File, scope: Scope, where: string, path: Path = [], depth = 0): void => {
    if (depth > 8) return void at(where, n, f, "a message followed too far to check");
    const next = (m: Node, p: Path = path, mf: File = f, ms: Scope = scope) => message(m, mf, ms, where, p, depth + 1);
    const name = callee(n);
    if (n.type === "Identifier") {
      const id = n.name as string;
      const param = parameter(id, scope);
      const values = f.named.get(id) ?? [];
      values.forEach((v) => next(v));
      if (param) {
        // Its default, used when a call leaves it out.
        if (param.fallback) next(param.fallback);
        const sites = param.fn.name ? (calls.get(param.fn.name) ?? []) : [];
        if (!sites.length) return void at(where, n, f, `"${id}" comes from a call it cannot find`);
        for (const s of sites) {
          const arg = (s.node.arguments as Node[])[param.index];
          if (!arg) continue;
          if (arg.type === "SpreadElement") at(where, arg, s.at, "a message passed by spreading");
          else next(arg, [...param.path, ...path], s.at, s.scope);
        }
      }
      if (!param && !values.length) at(where, n, f, `"${id}" is not found`);
      return;
    }
    if (n.type === "MemberExpression" && !n.computed && ((n.object as Node).property as Node | undefined)?.name === "dataset" && !path.length) {
      // Read from an element: what is set there, wherever it is set.
      const key = (n.property as Node).name as string;
      const sets = datasets.get(key) ?? [];
      if (!sets.length) at(where, n, f, `data-${key} is set nowhere`);
      for (const s of sets) next(s.value, [], s.at, s.scope);
      return;
    }
    if (n.type === "MemberExpression" && !n.computed) return next(n.object as Node, [(n.property as Node).name as string, ...path]);
    if (path.length) {
      const [step, ...rest] = path;
      if (n.type === "ArrayExpression" && typeof step === "number") {
        const item = (n.elements as Node[])[step];
        if (item?.type === "SpreadElement") return void at(where, item, f, "a message spread into an array");
        return item ? next(item, rest) : undefined;
      }
      if (n.type === "ObjectExpression" && typeof step === "string") {
        const props = n.properties as Node[];
        const prop = props.find((p) => p.type === "Property" && keyName(p) === step);
        if (prop) return next(prop.value as Node, rest);
        if (props.some((p) => p.type === "SpreadElement")) at(where, n, f, `"${step}" may come from a spread object`);
        return;
      }
      // An empty choice (`null`, `undefined`) asks nothing.
      if ((n.type === "Literal" && n.value === null) || (n.type === "Identifier" && n.name === "undefined")) return;
    }
    if (name && !["tx", "ask", "plural"].includes(name) && f.named.has(name)) return void f.named.get(name)!.forEach((v) => next(v));
    if (n.type === "ArrowFunctionExpression" || n.type === "FunctionExpression") return next(n.body as Node);
    if (n.type === "BlockStatement") {
      const returns = (b: Node): Node[] => (b.type === "ReturnStatement" ? [b] : b.type.includes("Function") ? [] : children(b).flatMap(returns));
      for (const r of returns(n)) if (r.argument) next(r.argument as Node);
      return;
    }
    if (n.type === "ConditionalExpression" || n.type === "LogicalExpression") {
      for (const c of [n.consequent, n.alternate, n.left, n.right].filter(isNode)) next(c);
      return;
    }
    if (path.length) return void at(where, n, f, `a message read as ${path.join(".")} out of a ${n.type}`);
    scan(n, f, where);
  };
  for (const s of confirms) {
    const first = (s.node.arguments as Node[])[0]!;
    const where = `confirmAction at ${s.at.file}:${s.node.loc!.start.line}`;
    // `confirmAction(...args)`: the message is the first item of what is spread.
    if (first.type === "SpreadElement") message(first.argument as Node, s.at, s.scope, where, [0]);
    else message(first, s.at, s.scope, where);
  }
  for (const s of asks) scan(s.node, s.at, `ask at ${s.at.file}:${s.node.loc!.start.line}`);
  return { problems, confirms: confirms.length, asks: asks.length };
}

describe("console confirmations", () => {
  it("fill their values through ask(), never into the text before its question is found", async () => {
    const { parse } = (await import(pathToFileURL(espreePath).href)) as { parse: (code: string, options: object) => Node };
    const sources = readdirSync(admin, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".js"))
      .map((f) => ({ file: f.replaceAll("\\", "/"), ast: parse(readFileSync(join(admin, f), "utf8"), { ecmaVersion: "latest", sourceType: "module", loc: true }) }));
    const { problems, confirms, asks } = scanConsole(sources);
    expect(problems).toEqual([]);
    // The scan finds the console's confirmations (it would pass on finding none).
    expect(confirms).toBeGreaterThan(40);
    expect(asks).toBeGreaterThan(25);
  });
});
