/**
 * What the installation makes by itself to try the product, as `install.sh` leaves it (the real seed command), and an
 * organization's first steps: an example is nobody's work, whoever changes one makes it theirs, and all of them go in
 * one go or none does. Against Postgres (TEST_DATABASE_URL; the schema is dropped and recreated).
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { SETUP_STEPS, type SetupState } from "@m-ai-a/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { demoDocs } from "../src/cli/demoDocs.js";
import { migrate } from "../src/db/migrate.js";
import { createSql } from "../src/db/pool.js";
import { createConversation, getAssistant } from "../src/db/store.js";
import { markEarlierExamples } from "../src/examples/earlier.js";
import { examplesOf, markExamples } from "../src/examples/marks.js";
import { setupState } from "../src/examples/setup.js";
import { purgeExpired } from "../src/lib/retention.js";
import { healthDeps, tenantHealth } from "../src/platform/health.js";
import { LANGUAGE_FILES } from "../src/i18n/languages/index.js";
import { pushKeys } from "../src/inbox/alerts.js";
import type { JobRow } from "../src/knowledge/jobs.js";
import { answerOnce } from "../src/runs/answer.js";
import { checkSuggestionsJob } from "../src/suggestions/check.js";
import { installDemoGallery } from "../src/templates/gallery.js";
import { consoleApp, lockWaiters, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const server = fileURLToPath(new URL("..", import.meta.url));
const tsx = createRequire(import.meta.url).resolve("tsx/cli");
const HOST = "https://assistant.example.org";
const shell = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("SEED_")));

/** The first setup as install.sh runs it, then a server on that database. */
async function installed(o: { args?: string[]; env?: Record<string, string>; url?: string } = {}): Promise<ConsoleApp & { owner: string; tenant: string }> {
  const sql = createSql(DB!, 1);
  await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  await migrate(sql);
  await sql.end({ timeout: 5 });
  const r = spawnSync(process.execPath, [tsx, "src/cli/seed.ts", ...(o.args ?? [])], {
    cwd: server,
    encoding: "utf8",
    env: { ...shell, DATABASE_URL: DB, SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", NODE_ENV: "test", PUBLIC_BASE_URL: o.url ?? HOST, DEFAULT_LANGUAGE: "it", ...o.env },
  });
  expect(r.status, r.stderr).toBe(0);
  const owner = /ga_admin_\S+/.exec(r.stdout)![0];
  const a = await consoleApp(DB!, { PUBLIC_BASE_URL: o.url ?? HOST, DEFAULT_LANGUAGE: "it" }, { keepSchema: true });
  // As the server does at start-up (main.ts).
  await pushKeys({ sql: a.sql, cfg: a.s.cfg, key: a.s.secretsKey, log: a.s.log }, { make: true });
  // consoleApp makes an organization of its own: only the installed one stays.
  await a.sql`DELETE FROM tenants WHERE id = ${a.tenantId}`;
  const [t] = await a.sql<{ id: string }[]>`SELECT id FROM tenants WHERE kind = 'customer'`;
  return { ...a, owner, tenant: t!.id, admin: (method, path, body) => a.call(owner, method, path, body) };
}

import { queryTokens } from "../src/knowledge/tokenize.js";
const SECOND: Record<"it" | "en" | "zh", string[]> = {
  it: [
    "Come funzionano gli utenti autenticati?",
    "Come fa l'assistente a riconoscere gli utenti autenticati sul sito?",
    "Come si riconoscono gli utenti che hanno già effettuato l'accesso al sito?",
    "Come riconosce l'assistente gli utenti autenticati?",
    "Come fa l'assistente a riconoscere un utente autenticato?",
    "Come si riconosce un utente autenticato?",
    "Come si riconosce chi ha già effettuato l'accesso?",
    "Come riconosce l'assistente chi ha effettuato l'accesso al sito?",
    "Come risponde l'assistente agli utenti autenticati?",
    "Come funzionano gli utenti autenticati e i contenuti riservati?",
    "Chi può leggere i contenuti riservati agli utenti autenticati?",
  ],
  en: ["How do signed-in users work?", "How does the assistant recognize signed-in users?", "How does the assistant recognise signed-in users of my website?"],
  zh: ["已登录用户如何使用？", "助手如何识别已登录用户？"],
};
const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
describe.skipIf(!DB)("probe", () => {
  it.each(["it", "en", "zh"] as const)("%s", async (lang) => {
    const a = await installed({ env: { DEFAULT_LANGUAGE: lang } });
    const [as] = await a.sql<{ id: string }[]>`SELECT id FROM assistants WHERE tenant_id = ${a.tenant}`;
    const row = (await getAssistant(a.sql, a.tenant, as!.id))!;
    const page = Object.fromEntries(demoDocs(lang).map((d) => [d.title, d.slug]));
    const want = ["embedding", "identity", "models"];
    const [q0, , q2] = LANGUAGE_FILES[lang].seed.suggestions;
    const FIRST: Record<string, string[]> = { en: ["How do I embed the assistant?", "How do I add the assistant to my website with one script tag?", "How do I embed the assistant on my website with one script tag?", "Which script tag do I add to my website to embed the assistant?"] };
    for (const [first, second] of (FIRST[lang] ?? [q0!]).flatMap((x) => (lang === "it" ? SECOND.it.slice(0, 2) : SECOND[lang]).map((y) => [x, y] as const))) {
      const qs = [first, second, q2!];
      const out: string[] = [];
      for (const order of ORDERS) {
        const history: { role: "user" | "assistant"; content: string }[] = [];
        const got: string[] = [];
        for (const i of order) {
          const r = await answerOnce({ sql: a.sql, models: a.s.models, log: a.s.log }, { tenantId: a.tenant, assistant: row, question: qs[i]!, access: [], history: [...history], locale: lang });
          const slug = page[r.citations[0]?.title ?? ""] ?? "NOTHING";
          got.push(slug === want[i] ? "ok" : `${want[i]}=${slug}`);
          history.push({ role: "user", content: qs[i]! }, { role: "assistant", content: r.answer });
        }
        out.push(order.map((i) => i + 1).join("") + ":" + got.join(","));
      }
      console.log(`PROBE ${lang} [${first}] [${second}] ${out.join(" | ")}`);
      const r = await answerOnce({ sql: a.sql, models: a.s.models, log: a.s.log }, { tenantId: a.tenant, assistant: row, question: second, access: [], locale: lang });
      console.log(`ANSWER ${lang} ${r.answer.replace(/\s+/g, " ").slice(0, 260)}`);
    }
    await a.close();
  }, 120_000);
});
