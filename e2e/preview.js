// The second e2e server: the new console's preview on (CONSOLE_PREVIEW), with its own port, database and files
// (e2e/.seed-preview.json, e2e/.mail-preview.jsonl). The main server runs with the preview off, so every other spec
// proves the product unchanged while it is off. Specs of the new console run against this one (project "preview").
import { databaseUrl, ports } from "./run.js";

const database = new URL(databaseUrl);
database.pathname += "_preview";

export const preview = {
  port: ports.preview,
  database: database.href,
  state: "preview",
};
