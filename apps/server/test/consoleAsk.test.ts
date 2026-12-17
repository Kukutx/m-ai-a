/**
 * Every confirmation of the classic console that fills values into its text goes through ask(tx(template), …values):
 * its question is then found in the template before a name, a title or a list fills it, so a value's own «?» or «. »
 * never cuts the title (lib/words.js askParts). A source scan of static/admin: tx() with values, or a template string
 * with values, in a confirmation's message (directly, through a const or a local function) fails here.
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

/** The places in one file where a confirmation's text is filled with values outside ask(). */
function filledOutsideAsk(file: string, ast: Node) {
  // What a name stands for in this file: its const/let values and its functions' bodies (any scope: stricter).
  const named = new Map<string, Node[]>();
  const add = (name: string, n: Node) => named.set(name, [...(named.get(name) ?? []), n]);
  const index = (n: Node) => {
    if (n.type === "VariableDeclarator" && (n.id as Node).type === "Identifier" && n.init) add((n.id as Node).name as string, n.init as Node);
    if (n.type === "FunctionDeclaration" && n.id) add((n.id as Node).name as string, n.body as Node);
    children(n).forEach(index);
  };
  index(ast);

  const problems: string[] = [];
  const at = (n: Node, where: string, what: string) => problems.push(`${file}:${n.loc!.start.line} (${where}) ${what}`);
  /** Values filled in anywhere in `n`: tx() with values or a template string with values; ask() fills its own. */
  const scan = (n: Node, where: string) => {
    const name = callee(n);
    if (name === "ask") return scan((n.arguments as Node[])[0]!, where);
    if (name === "tx" && (n.arguments as Node[]).length > 1) at(n, where, "tx() with values");
    if (n.type === "TemplateLiteral" && (n.expressions as Node[]).length) at(n, where, "a template string with values");
    // A function written inside the message is not the message.
    if (n.type === "ArrowFunctionExpression" || n.type === "FunctionExpression") return;
    for (const c of children(n)) scan(c, where);
  };
  /** A confirmation's message: followed through a const, a local function's result and either branch of a choice. */
  const message = (n: Node, where: string, depth = 0): void => {
    if (depth > 4) return;
    const name = callee(n);
    if (n.type === "Identifier") return void (named.get(n.name as string) ?? []).forEach((v) => message(v, where, depth + 1));
    if (name && !["tx", "ask", "plural"].includes(name) && named.has(name)) return void named.get(name)!.forEach((v) => message(v, where, depth + 1));
    if (n.type === "ArrowFunctionExpression" || n.type === "FunctionExpression") return message(n.body as Node, where, depth + 1);
    if (n.type === "BlockStatement") {
      const returns = (b: Node): Node[] =>
        b.type === "ReturnStatement" ? [b] : b.type.includes("Function") ? [] : children(b).flatMap(returns);
      for (const r of returns(n)) if (r.argument) message(r.argument as Node, where, depth + 1);
      return;
    }
    if (n.type === "ConditionalExpression" || n.type === "LogicalExpression") {
      for (const c of [n.consequent, n.alternate, n.left, n.right].filter(isNode)) message(c, where, depth + 1);
      return;
    }
    scan(n, where);
  };
  let confirms = 0;
  let asks = 0;
  const visit = (n: Node) => {
    const name = callee(n);
    if (name === "confirmAction" && isNode((n.arguments as Node[])[0])) {
      confirms++;
      const first = (n.arguments as Node[])[0]!;
      // A message handed over whole (`...confirm`, `texts.ask`) is checked where it is written.
      if (first.type !== "SpreadElement") message(first, `confirmAction at line ${n.loc!.start.line}`);
    }
    if (name === "ask") {
      asks++;
      scan(n, `ask at line ${n.loc!.start.line}`);
    }
    children(n).forEach(visit);
  };
  visit(ast);
  return { problems, confirms, asks };
}

describe("console confirmations", () => {
  it("fill their values through ask(), never into the text before its question is found", async () => {
    const { parse } = (await import(pathToFileURL(espreePath).href)) as { parse: (code: string, options: object) => Node };
    const files = readdirSync(admin, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".js"));
    let confirms = 0;
    let asks = 0;
    const problems: string[] = [];
    for (const file of files) {
      const ast = parse(readFileSync(join(admin, file), "utf8"), { ecmaVersion: "latest", sourceType: "module", loc: true });
      const r = filledOutsideAsk(file.replaceAll("\\", "/"), ast);
      confirms += r.confirms;
      asks += r.asks;
      problems.push(...r.problems);
    }
    expect(problems).toEqual([]);
    // The scan finds the console's confirmations (it would pass on finding none).
    expect(confirms).toBeGreaterThan(40);
    expect(asks).toBeGreaterThan(25);
  });
});
