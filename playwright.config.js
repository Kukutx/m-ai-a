// Browser tests of the admin console against a real server and database: `pnpm e2e`.
// See e2e/start-server.mjs for what the server gets (fresh database, first-run seed, no model provider).
import { defineConfig, devices } from "@playwright/test";
import { preview } from "./e2e/preview.js";
import { ports } from "./e2e/run.js";

// E2E_DATABASE_URL is required, and each run takes free ports unless it is given them (e2e/run.js).
const port = ports.main;
// Two servers, each with its own fresh database: the product as it ships, and the new console's preview.
const server = { command: "node e2e/start-server.mjs", reuseExistingServer: false, timeout: 120_000, stdout: "ignore", stderr: "pipe" };
// Lets a machine with a preinstalled Chromium use it instead of `playwright install`.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: "e2e",
  // One shared database per server: tests run one after another.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "retain-on-failure",
    launchOptions: { executablePath },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: [/phone\.spec/, /console-(next(-[\w-]+)?|cookie)\.spec/] },
    { name: "phone", use: { ...devices["Pixel 7"] }, testMatch: /phone\.spec/ },
    // The new console, against the server with its preview on (e2e/preview.js).
    { name: "preview", use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${preview.port}` }, testMatch: /console-(next(-[\w-]+)?|cookie)\.spec/ },
  ],
  webServer: [
    { ...server, url: `http://localhost:${port}/healthz`, env: { E2E_PORT: String(port), CONSOLE_PREVIEW: "false" } },
    {
      ...server,
      url: `http://localhost:${preview.port}/healthz`,
      env: { E2E_PORT: String(preview.port), E2E_DATABASE_URL: preview.database, E2E_STATE: preview.state, CONSOLE_PREVIEW: "true" },
    },
  ],
});
