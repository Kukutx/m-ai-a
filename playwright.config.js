// Browser tests of the admin console against a real server and database: `pnpm e2e`.
// See e2e/start-server.mjs for what the server gets (fresh database, first-run seed, no model provider).
import { defineConfig, devices } from "@playwright/test";
import { preview } from "./e2e/preview.js";

const port = Number(process.env.E2E_PORT ?? 8788);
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
    {
      name: "preview",
      use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${preview.port}` },
      testMatch: /console-(next(-[\w-]+)?|cookie)\.spec/,
      testIgnore: /console-next-devices\.spec/,
    },
    // The new console on a tablet upright and sideways, a tablet with the text at 125 %, a foldable open (in Italian) and
    // a phone with the text at 125 % (textScale: e2e/console-next-devices.spec.js), on Chromium as everywhere else.
    ...[
      { name: "tablet", use: devices["iPad Mini"] },
      { name: "tablet-landscape", use: devices["iPad Mini landscape"] },
      { name: "tablet-text", use: { ...devices["iPad Mini"], textScale: 1.25 } },
      // In Italian, the console's longest words, where a table is nearest its edge (984 px, the drawer).
      { name: "foldable", use: { ...devices["Galaxy Z Fold 7"], locale: "it-IT" } },
      { name: "phone-text", use: { ...devices["Pixel 7"], textScale: 1.25 } },
    ].map(({ name, use }) => ({
      name,
      use: { ...use, defaultBrowserType: "chromium", baseURL: `http://localhost:${preview.port}` },
      testMatch: /console-next-devices\.spec/,
    })),
  ],
  webServer: [
    { ...server, url: `http://localhost:${port}/healthz`, env: { E2E_PORT: String(port), CONSOLE_PREVIEW: "false" } },
    {
      ...server,
      url: `http://localhost:${preview.port}/healthz`,
      // Webhook tests deliver to a sink on this machine (console-next-webhooks.spec.js); the main server keeps the block.
      env: { E2E_PORT: String(preview.port), E2E_DATABASE_URL: preview.database, E2E_STATE: preview.state, CONSOLE_PREVIEW: "true", OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true" },
    },
  ],
});
