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

// A fourth one, as install.sh leaves a server (first-day.spec.js, which starts it): an address of its own on https, the
// first setup's own items and the notes of the releases as they are, and the first run not done. The browser finds that
// address on the port after the server's, where the spec puts https before it (e2e/https-door.js).
const installedDatabase = new URL(mainDatabase);
installedDatabase.pathname += "_first_day";
const installedPort = Number(process.env.E2E_FIRST_DAY_PORT ?? platform.port + 1);
export const installed = {
  port: installedPort,
  doorPort: Number(process.env.E2E_FIRST_DAY_DOOR_PORT ?? installedPort + 1),
  database: installedDatabase.href,
  state: "first-day",
  origin: "https://assistant.example.org",
};
