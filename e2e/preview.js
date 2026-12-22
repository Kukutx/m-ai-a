// The second e2e server: the new console's preview on (CONSOLE_PREVIEW), with its own port, database and files
// (e2e/.seed-preview.json, e2e/.mail-preview.jsonl). The main server runs with the preview off, so every other spec
// proves the product unchanged while it is off. Specs of the new console run against this one (project "preview").
const mainDatabase = process.env.E2E_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/m_ai_a_e2e";
const database = new URL(mainDatabase);
database.pathname += "_preview";

export const preview = {
  port: Number(process.env.E2E_PREVIEW_PORT ?? Number(process.env.E2E_PORT ?? 8788) + 1),
  database: database.href,
  state: "preview",
};

// A third one, the new console for the provider's staff only (CONSOLE_PREVIEW=platform, with the platform API): started
// by the spec that needs it (console-next-tabs.spec.js), on the port after the preview's.
const platformDatabase = new URL(mainDatabase);
platformDatabase.pathname += "_platform";
export const platform = {
  port: Number(process.env.E2E_PLATFORM_PORT ?? preview.port + 1),
  database: platformDatabase.href,
  state: "platform",
  token: "platform-token-for-e2e-only-0123456789abcdef",
};
