/**
 * A server process for parkedRestart.test.ts: the app with the stub models (no cloud model), against DATABASE_URL, on a
 * free port it prints («READY <port>»). Like main.ts it reaps lost runs and continues the parked runs that can go on,
 * every PARK_SWEEP_MS.
 */
import { serve } from "@hono/node-server";
import { loadConfig } from "../../src/config.js";
import { createSql } from "../../src/db/pool.js";
import { createApp } from "../../src/http/app.js";
import { createLogger } from "../../src/lib/log.js";
import { ModelRegistry } from "../../src/models/registry.js";
import { createServices } from "../../src/services.js";
import { FastModel, StepModel } from "./stepModel.js";

const url = process.env.DATABASE_URL!;
const every = Number(process.env.PARK_SWEEP_MS ?? 250);
const sql = createSql(url, 5);
const cfg = loadConfig({
  SECRET_KEY: "test-secret-key-0123456789abcdefghijkl",
  DATABASE_URL: url,
  LOG_LEVEL: "silent",
  SERVE_WIDGET: "false",
  SERVE_CONSOLE: "false",
  OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true",
  RATE_LIMIT_RUNS_PER_MINUTE: "1000",
});
const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
models.register(new StepModel(), ["agent"]);
models.register(new FastModel(), ["fast"]);
const s = createServices(cfg, { sql, log: createLogger("silent"), models });
await s.bus.listen();
void s.parking.resumeDue().catch(() => {});
setInterval(() => void s.executor.reapStale().catch(() => {}), 1000);
setInterval(() => void s.parking.resumeDue().catch(() => {}), every);
serve({ fetch: createApp(s).fetch, hostname: "127.0.0.1", port: 0 }, (info) => console.log(`READY ${info.port}`));
