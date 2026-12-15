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
