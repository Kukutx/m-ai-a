/**
 * Command-line tools name themselves in their hints as they were started: `pnpm seed` in a
 * source checkout, `node dist/cli/seed.js` on an installed server (where there is no pnpm).
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { commandName } from "../src/cli/command.js";
import { demoOrigins, isLocalAddress, readSeedOptions, SEED_DEFAULTS } from "../src/cli/seedSetup.js";
import { migrate } from "../src/db/migrate.js";
import { createSql } from "../src/db/pool.js";
import { LANGUAGE_FILES } from "../src/i18n/languages/index.js";
import { previousKeyAdvice } from "../src/ops/rotateSecrets.js";
import { GALLERY_SITES as DEMO_SITES } from "../src/templates/gallery.js";

const DB = process.env.TEST_DATABASE_URL;
const server = fileURLToPath(new URL("..", import.meta.url));
const tsx = createRequire(import.meta.url).resolve("tsx/cli");
// Without SEED_* variables from this shell, and not as a package script.
const { npm_lifecycle_event: _event, ...env } = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("SEED_")));

describe("command names in hints", () => {
  it("names the command that was run", () => {
    // The container image: `docker compose exec server node dist/cli/seed.js`, from /app.
    expect(commandName("seed", ["/usr/local/bin/node", "/app/dist/cli/seed.js"], {}, "/app")).toBe("node dist/cli/seed.js");
    expect(commandName("seed", ["/usr/local/bin/node", "/srv/ga/dist/cli/seed.js"], {}, "/srv")).toBe("node ga/dist/cli/seed.js");
    expect(commandName("seed", ["/usr/local/bin/node", "/opt/my app/dist/cli/seed.js"], {}, "/opt/my app/dist")).toBe("node cli/seed.js");
    expect(commandName("seed", ["/usr/local/bin/node", "/opt/my app/dist/cli/seed.js"], {}, "/opt")).toBe('node "my app/dist/cli/seed.js"');
    // A source checkout: the package script, or tsx on the source file.
    expect(commandName("seed", ["/usr/local/bin/node", "/src/apps/server/src/cli/seed.ts"], { npm_lifecycle_event: "seed" }, "/src/apps/server")).toBe("pnpm seed");
    expect(commandName("seed", ["/usr/local/bin/node", "/src/apps/server/src/cli/seed.ts"], { npm_lifecycle_event: "test" }, "/src/apps/server")).toBe("tsx src/cli/seed.ts");
  });

  it("seed: the first assistant's texts come from options, then SEED_* variables, then the defaults", () => {
    expect(readSeedOptions([], {})).toEqual({
      newAdminKey: false,
      demoGallery: false,
      language: "en",
      texts: { assistantName: SEED_DEFAULTS.assistantName, greeting: SEED_DEFAULTS.greeting, suggestions: SEED_DEFAULTS.suggestions, disclaimer: SEED_DEFAULTS.disclaimer },
      textsGiven: false,
    });
    expect(readSeedOptions(["--demo-gallery"], { SEED_OTHER: "x" }).textsGiven).toBe(false);
    expect(readSeedOptions(["--disclaimer", ""], {}).textsGiven).toBe(true);
    // A value starting with "-" in the "=" form, as the docs say.
    expect(readSeedOptions(["--greeting=-Hi"], {}).texts.greeting).toBe("-Hi");
    const env = { SEED_ASSISTANT_NAME: "Sportello", SEED_GREETING: "Buongiorno", SEED_SUGGESTIONS: " Orari | | Certificati ", SEED_DISCLAIMER: "" };
    expect(readSeedOptions(["--new-admin-key"], env)).toEqual({
      newAdminKey: true,
      demoGallery: false,
      language: "en",
      texts: { assistantName: "Sportello", greeting: "Buongiorno", suggestions: ["Orari", "Certificati"], disclaimer: null },
      textsGiven: true,
    });
    // An option wins over its variable; an empty name keeps the default.
    expect(readSeedOptions(["--greeting", "Hello", "--assistant-name", " ", "--suggestions", "", "--demo-gallery"], env)).toMatchObject({
      demoGallery: true,
      texts: { assistantName: SEED_DEFAULTS.assistantName, greeting: "Hello", suggestions: [], disclaimer: null },
    });
    expect(() => readSeedOptions(["--greting", "x"], {})).toThrow(/greting/);
  });

  it("seed: the example sites are added only when asked for, by option or variable (option wins)", () => {
    expect(readSeedOptions(["--no-demo-gallery"], {}).demoGallery).toBe(false);
    for (const v of ["false", "0", "No", " off "]) expect(readSeedOptions([], { SEED_DEMO_GALLERY: v }).demoGallery, v).toBe(false);
    for (const v of ["true", "1", "yes", "ON"]) expect(readSeedOptions([], { SEED_DEMO_GALLERY: v }).demoGallery, v).toBe(true);
    expect(readSeedOptions([], { SEED_DEMO_GALLERY: "" }).demoGallery).toBe(false);
    expect(readSeedOptions(["--demo-gallery"], { SEED_DEMO_GALLERY: "false" }).demoGallery).toBe(true);
    expect(readSeedOptions(["--no-demo-gallery"], { SEED_DEMO_GALLERY: "true" }).demoGallery).toBe(false);
    expect(() => readSeedOptions([], { SEED_DEMO_GALLERY: "maybe" })).toThrow(/SEED_DEMO_GALLERY must be true or false/);
    // Only on/off options take the "--no-" form.
    expect(() => readSeedOptions(["--no-greeting"], {})).toThrow();
  });

  it("seed: the demo widget allows local development servers only for a server on this computer", () => {
    for (const local of ["http://localhost:8787", "http://127.0.0.1:8787", "http://[::1]:8787", "http://app.localhost"]) {
      expect(isLocalAddress(local), local).toBe(true);
      expect(demoOrigins(local)).toEqual([new URL(local).origin, ...SEED_DEFAULTS.devOrigins]);
    }
    for (const remote of ["https://assistant.example.org", "http://10.0.0.5:8787", "https://localhost.example.org/base"]) {
      expect(isLocalAddress(remote), remote).toBe(false);
      expect(demoOrigins(remote)).toEqual([new URL(remote).origin]);
    }
    expect(demoOrigins("https://assistant.example.org/path/")).toEqual(["https://assistant.example.org"]);
  });

  it.skipIf(!DB)("seed: a real host gets its own site only, and the texts asked for (postgres)", async () => {
    const sql = createSql(DB!, 1);
    try {
      await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
      const run = (args: string[], extra: Record<string, string>) =>
        spawnSync(process.execPath, [tsx, "src/cli/seed.ts", ...args], { cwd: server, encoding: "utf8", env: { ...env, DATABASE_URL: DB, SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", NODE_ENV: "test", ...extra } });
      const bad = run(["--greeting", "x".repeat(501)], { PUBLIC_BASE_URL: "https://assistant.example.org" });
      expect(bad.status, bad.stderr).toBe(2);
      expect(bad.stderr).toMatch(/The assistant's texts do not fit: greeting/);
      expect((await sql`SELECT count(*)::int AS n FROM tenants`)[0]!.n).toBe(0);
      // Texts are checked on the first run only: a long one left in the environment does not stop other runs.
      const keyless = run(["--new-admin-key"], { PUBLIC_BASE_URL: "https://assistant.example.org", SEED_GREETING: "x".repeat(501) });
      expect(keyless.status, keyless.stderr).toBe(1);
      expect(keyless.stderr).toContain("No tenant yet");
      expect(keyless.stderr).not.toContain("do not fit");

      const r = run(["--assistant-name", "Sportello digitale", "--demo-gallery"], { PUBLIC_BASE_URL: "https://assistant.example.org", SEED_GREETING: "Buongiorno, come posso essere utile?", SEED_SUGGESTIONS: "Orari|Certificati" });
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toContain("m-ai-a is ready.");
      // The demo gallery, asked for: every widget allows this server's own site only, the gallery's with a daily budget.
      expect(r.stdout).toContain(`Demo gallery (${DEMO_SITES.length} example sites`);
      expect(r.stdout).toContain("\n  https://assistant.example.org/demo\n");
      for (const site of DEMO_SITES) expect(r.stdout).toContain(`/demo?site=${site.template}&lang=${site.lang} `);
      const widgets = await sql<{ name: string; allowed_origins: string[]; daily_token_budget: number | null }[]>`
        SELECT name, allowed_origins, daily_token_budget FROM widgets ORDER BY created_at, id`;
      expect(widgets.map((x) => x.name)).toEqual(["Demo widget", ...DEMO_SITES.map((x) => `${x.brand} demo widget`)]);
      for (const x of widgets) expect(x.allowed_origins, x.name).toEqual(["https://assistant.example.org"]);
      expect(widgets.map((x) => x.daily_token_budget)).toEqual([null, ...DEMO_SITES.map(() => 300_000)]);
      const [a] = await sql<{ name: string; greeting: string; suggestions: string[]; disclaimer: string | null }[]>`
        SELECT name, greeting, suggestions, disclaimer FROM assistants ORDER BY created_at, id LIMIT 1`;
      expect(a).toEqual({ name: "Sportello digitale", greeting: "Buongiorno, come posso essere utile?", suggestions: ["Orari", "Certificati"], disclaimer: SEED_DEFAULTS.disclaimer });

      // Already seeded: a new key works with a long text in the environment, and texts given are reported as not applied.
      const key = run(["--new-admin-key"], { PUBLIC_BASE_URL: "https://assistant.example.org", SEED_GREETING: "x".repeat(501) });
      expect(key.status, key.stderr).toBe(0);
      expect(key.stdout).toMatch(/New admin key for tenant My organization .*\n\n {2}ga_admin_\S+/);
      const again = run(["--greeting", "Hello"], { PUBLIC_BASE_URL: "https://assistant.example.org" });
      expect(again.status, again.stderr).toBe(0);
      expect(again.stdout).toContain("Already seeded.");
      expect(again.stdout).toContain("texts given were not applied: change them in the console");
      const plain = run([], { PUBLIC_BASE_URL: "https://assistant.example.org" });
      expect(plain.stdout).toContain("Already seeded.");
      expect(plain.stdout).not.toContain("not applied");
      // The gallery is not added or refreshed unless asked for.
      expect(plain.stdout).not.toContain("Demo gallery");
      expect((await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM widgets`)[0]!.n).toBe(1 + DEMO_SITES.length);
      expect((await sql<{ greeting: string }[]>`SELECT greeting FROM assistants`)[0]!.greeting).toBe("Buongiorno, come posso essere utile?");

      await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
      const local = run([], { PUBLIC_BASE_URL: "http://localhost:8787" });
      expect(local.status, local.stderr).toBe(0);
      // The example sites are asked for, never added by themselves: the command says how.
      expect(local.stdout).not.toContain("Demo gallery");
      expect(local.stdout).toContain("tsx src/cli/seed.ts --demo-gallery");
      expect((await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM widgets`)[0]!.n).toBe(1);
      const [lw] = await sql<{ allowed_origins: string[] }[]>`SELECT allowed_origins FROM widgets`;
      expect(lw!.allowed_origins).toEqual(["http://localhost:8787", ...SEED_DEFAULTS.devOrigins]);
      const [la] = await sql<{ name: string; greeting: string }[]>`SELECT name, greeting FROM assistants`;
      expect(la).toEqual({ name: SEED_DEFAULTS.assistantName, greeting: SEED_DEFAULTS.greeting });

      // The installation's language (1.0.43): texts from its file, and a demo widget that speaks it.
      const seeded = async () => ({
        assistant: (await sql<{ name: string; greeting: string; suggestions: string[]; disclaimer: string | null }[]>`SELECT name, greeting, suggestions, disclaimer FROM assistants`)[0],
        // The language its texts are in, so widgets in other languages show them as such.
        mainLanguage: (await sql<{ main_language: string | null }[]>`SELECT main_language FROM assistants`)[0]!.main_language,
        locale: (await sql<{ default_locale: string | null }[]>`SELECT default_locale FROM widgets`)[0]!.default_locale,
      });
      await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
      const italian = run([], { PUBLIC_BASE_URL: "https://assistant.example.org", DEFAULT_LANGUAGE: "it", SEED_DEMO_GALLERY: "false" });
      expect(italian.status, italian.stderr).toBe(0);
      expect(await seeded()).toEqual({ assistant: { ...LANGUAGE_FILES.it.seed, name: LANGUAGE_FILES.it.seed.assistantName, assistantName: undefined }, mainLanguage: "it", locale: "it" });
      // The organization, the demo widget and the demo source are named in it too (1.0.55).
      const names = async () => ({
        organization: (await sql<{ name: string }[]>`SELECT name FROM tenants`)[0]!.name,
        widget: (await sql<{ name: string }[]>`SELECT name FROM widgets`)[0]!.name,
        source: (await sql<{ name: string }[]>`SELECT name FROM knowledge_sources`)[0]!.name,
      });
      expect(await names()).toEqual(LANGUAGE_FILES.it.seedNames);
      expect(LANGUAGE_FILES.it.seedNames).toEqual({ organization: "La mia organizzazione", widget: "Widget di prova", source: "Guida introduttiva (prova)" });
      // --lang wins over DEFAULT_LANGUAGE, and a text given still wins over the language's.
      await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
      const german = run(["--lang", "de", "--greeting", "Willkommen!", "--no-demo-gallery"], { PUBLIC_BASE_URL: "https://assistant.example.org", DEFAULT_LANGUAGE: "it" });
      expect(german.status, german.stderr).toBe(0);
      expect(await seeded()).toMatchObject({ assistant: { name: LANGUAGE_FILES.de.seed.assistantName, greeting: "Willkommen!", suggestions: LANGUAGE_FILES.de.seed.suggestions }, mainLanguage: "de", locale: "de" });
      const wrong = run(["--lang", "xx"], { PUBLIC_BASE_URL: "https://assistant.example.org" });
      expect(wrong.status).toBe(2);
      expect(wrong.stderr).toContain("--lang must be one of en, it, zh, es, fr, de, ja, pt");
    } finally {
      await sql.end({ timeout: 5 });
    }
  }, 60_000);

  it.skipIf(!DB)("seed: example sites that fail leave the first setup done; on their own they fail the run (postgres)", async () => {
    const sql = createSql(DB!, 1);
    try {
      await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
      await migrate(sql);
      // The gallery's evaluation suites cannot be stored; the first setup has none.
      await sql.unsafe(`CREATE FUNCTION no_suites() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'no suites here'; END $$;
        CREATE TRIGGER no_suites BEFORE INSERT ON eval_suites FOR EACH ROW EXECUTE FUNCTION no_suites();`);
      const run = (args: string[]) =>
        spawnSync(process.execPath, [tsx, "src/cli/seed.ts", ...args], {
          cwd: server,
          encoding: "utf8",
          env: { ...env, DATABASE_URL: DB, SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", NODE_ENV: "test", PUBLIC_BASE_URL: "https://assistant.example.org" },
        });
      const first = run(["--demo-gallery"]);
      expect(first.status, first.stderr).toBe(0);
      expect(first.stdout).toContain("m-ai-a is ready.");
      expect(first.stdout).toMatch(/ga_admin_\S+/);
      expect(first.stderr).toContain("The example sites were not added (no suites here). Add them later with `tsx src/cli/seed.ts --demo-gallery`.");
      expect((await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM tenants`)[0]!.n).toBe(1);
      const asked = run(["--demo-gallery"]);
      expect(asked.status).not.toBe(0);
      expect(asked.stderr).toContain("no suites here");
    } finally {
      await sql.end({ timeout: 5 });
    }
  }, 60_000);

  it.skipIf(!DB)("seed names itself in its hints (postgres)", async () => {
    const sql = createSql(DB!, 1);
    try {
      await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    } finally {
      await sql.end({ timeout: 5 });
    }
    const r = spawnSync(process.execPath, [tsx, "src/cli/seed.ts", "--new-admin-key"], {
      cwd: server,
      encoding: "utf8",
      env: { ...env, DATABASE_URL: DB, SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", NODE_ENV: "test" },
    });
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toContain("No tenant yet: run `tsx src/cli/seed.ts` without flags first.");
  });
});

describe("package scripts", () => {
  it("every tool that reads the configuration loads the checkout's .env, as `pnpm dev` does", () => {
    const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> };
    const tools = Object.entries(scripts).filter(([, cmd]) => /\bsrc\/(cli\/\w+|main)\.ts\b/.test(cmd));
    const reading = tools.filter(([, cmd]) => {
      const file = cmd.match(/\bsrc\/[\w/]+\.ts\b/)![0];
      // A tool with its own fixed configuration (openapi) passes it in; the others read the environment as it is.
      return /loadConfigOrExit\(\)/.test(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
    });
    expect(reading.map(([name]) => name).sort()).toEqual(["console-access", "dev", "migrate", "rotate-secrets", "seed"]);
    for (const [name, cmd] of reading) expect(cmd, name).toContain("--env-file-if-exists=../../.env");
  });
});

describe("rotate-secrets: how long the former key stays", () => {
  it("says to keep SECRET_KEY_PREVIOUS until the newest channel erasure record ends, else to remove it after the sessions", () => {
    expect(previousKeyAdvice({ count: 0, until: null })).toBe("Remove SECRET_KEY_PREVIOUS once sessions signed with it have expired.");
    const line = previousKeyAdvice({ count: 3, until: new Date("2026-12-30T03:41:20.500Z") });
    // Rounded up to the minute: never earlier than the record's end.
    expect(line).toMatch(/^Keep SECRET_KEY_PREVIOUS until 2026-12-30 03:42 UTC, then remove it: 3 channel erasure records /);
    expect(previousKeyAdvice({ count: 1, until: new Date("2026-12-30T03:41:00.000Z") })).toMatch(/until 2026-12-30 03:41 UTC, then remove it: 1 channel erasure record match/);
  });
});

describe("rotate-secrets: its options", () => {
  /** Without a database or SECRET_KEY: what is tested here stops before either is read. */
  const run = (...args: string[]) => {
    const { DATABASE_URL: _db, SECRET_KEY: _key, SECRET_KEY_PREVIOUS: _previous, ...bare } = env;
    return spawnSync(process.execPath, [tsx, "src/cli/rotateSecrets.ts", ...args], { cwd: server, encoding: "utf8", env: { ...bare, NODE_ENV: "test" } });
  };

  it("shows its usage with --help, without a configuration", () => {
    for (const flag of ["--help", "-h"]) {
      const r = run(flag);
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toContain("tsx src/cli/rotateSecrets.ts --before-1.0.45");
      expect(r.stdout).toContain("--dry-run");
    }
  }, 60_000);

  it("stops on an option it does not know, before anything is read or changed", () => {
    for (const args of [["--dryrun"], ["--before-1.0.44"], ["help"], ["--dry-run", "--before"]]) {
      const r = run(...args);
      expect(r.status, args.join(" ")).toBe(2);
      expect(r.stderr).toContain("Nothing was changed.");
      expect(r.stderr).not.toContain("Invalid configuration");
    }
  }, 60_000);

  it("refuses a dry run of the move back, before anything is read", () => {
    for (const args of [["--dry-run", "--before-1.0.45"], ["--before-1.0.45", "--dry-run"]]) {
      const r = run(...args);
      expect(r.status, args.join(" ")).toBe(2);
      expect(r.stderr).toContain("--before-1.0.45 has no dry run");
      expect(r.stderr).not.toContain("Invalid configuration");
    }
  }, 60_000);
});
