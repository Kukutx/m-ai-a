// @vitest-environment happy-dom
/**
 * The audit log names every action in words: each action the server can write (from every admin route through
 * auditAction(), and those its sign-in, platform and sync code write themselves) has a label in the console's
 * Registro, so no raw code such as `saved-replies.create` reaches a person. One it does not know reads «Other change».
 * The new console's platform log (apps/console/src/platform/logWords.ts) keeps the same actions and is held to the same.
 * No database: the routes are read from the app as built.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/app.js";
import { auditAction } from "../src/lib/audit.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

let platformLog: { knownLogAction: (a: string) => boolean };
let view: { knownAction: (a: string) => boolean; actionLabel: (a: string) => string };

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  view = await import("../static/admin/lib/auditLabels.js");
  // By its address: another package's source, outside this one's types.
  platformLog = await import(/* @vite-ignore */ join(import.meta.dirname, "..", "..", "console", "src", "platform", "logWords.ts"));
});

/** Every action the audit middleware writes for the app's admin routes. */
async function routeActions(): Promise<Set<string>> {
  const cfg = loadConfig({ SECRET_KEY: "x".repeat(32), LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
  const s = createServices(cfg, { log: createLogger("silent"), models: new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }) });
  try {
    const app = createApp(s);
    const out = new Set<string>();
    for (const r of app.routes) {
      if (!r.path.startsWith("/v1/admin/") || r.method === "ALL") continue;
      const a = auditAction(r.method, r.path);
      if (a) out.add(a.action);
    }
    return out;
  } finally {
    await s.sql.end({ timeout: 1 });
  }
}

const SRC = join(import.meta.dirname, "..", "src");
const DOTTED = /"([a-z][a-z-]*\.[a-z][a-z-]*)"/g;

/**
 * Actions written outside the middleware, read from the code: the names in calls of an audit helper
 * (`audit(…)`, `accounts.audit(…)`, `keyAudit(…)`, `recordAudit(…)`, `auditAll(…)` for every tenant, and the
 * platform log's `platformLog(…)` and `recordPlatformLog(…)`) and in `action` values and variables.
 * A step's confirmation (`confirm: { action: … }`) is not an audit entry.
 */
function writtenActions(): Set<string> {
  const out = new Set<string>();
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
  for (const f of files) {
    const text = readFileSync(join(SRC, f), "utf8");
    if (!/recordAudit|\baudit\(|keyAudit\(|auditAll\(|platformLog\(|recordPlatformLog\(/.test(text)) continue;
    const pieces = [
      ...[...text.matchAll(/\b(?:audit|keyAudit|recordAudit|auditAll|platformLog|recordPlatformLog)\(([^;]*?)\)\s*[;,)]/gs)].map((m) => m[1]!),
      ...[...text.matchAll(/(?<!confirm: \{ )\baction: ([^,}\n]+)/g)].map((m) => m[1]!),
      ...[...text.matchAll(/\bconst action = ([^;]+);/g)].map((m) => m[1]!),
    ];
    for (const p of pieces) for (const m of p.matchAll(DOTTED)) out.add(m[1]!);
  }
  return out;
}

describe("audit log labels", () => {
  it("reads the actions the server writes", async () => {
    const routes = await routeActions();
    expect(routes.size).toBeGreaterThan(80);
    // The scan of the code still finds the names written outside the middleware.
    const written = writtenActions();
    for (const a of ["auth.login", "auth.step-up", "auth.key-session", "tenant.suspend", "vendor.update", "sources.shorter-list-applied", "conversations.release"]) expect(written).toContain(a);
    // The routes behind the codes a person saw in the Registro.
    for (const a of ["saved-replies.create", "examples.create", "public-name.upsert", "channels.reveal", "readiness.confirm"]) expect(routes).toContain(a);
  });

  it("names every action the server can write", async () => {
    const all = [...new Set([...(await routeActions()), ...writtenActions()])].sort();
    expect(all.filter((a) => !view.knownAction(a)), "actions shown as «Other change»").toEqual([]);
    expect(all.filter((a) => !platformLog.knownLogAction(a)), "actions the new console's platform log shows as «Other change»").toEqual([]);
  });

  it("never shows a code: an unknown action is «Other change»", () => {
    expect(view.actionLabel("something.new")).toBe("Other change");
    expect(view.actionLabel("plain")).toBe("Other change");
    expect(view.actionLabel("saved-replies.create")).toBe("Quick reply: create");
    expect(view.actionLabel("public-name.upsert")).toBe("Name people see: save");
    expect(view.actionLabel("examples.create")).toBe("Ready-made quick replies added");
  });

  it("reads only its own names and exactly two parts", () => {
    for (const a of ["users.create.extra", "constructor", "constructor.create", "users.constructor", "toString", "__proto__.create", "users.", ".create"]) {
      expect(view.knownAction(a), a).toBe(false);
      expect(view.actionLabel(a), a).toBe("Other change");
    }
  });
});
