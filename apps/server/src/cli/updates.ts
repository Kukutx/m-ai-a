/**
 * The nightly update's questions to the server (updates/night.ts), asked by the host's update script
 * (deploy/single-server/night-upgrade.sh) inside the server's container:
 *
 *   node dist/cli/updates.js due [--claim] [--now <ISO time>]
 *   node dist/cli/updates.js report --outcome ok|failed [--step backup|update]
 */
import { loadConfigOrExit } from "../config.js";
import { createSql } from "../db/pool.js";
import { setDefaultLanguage } from "../i18n/messages.js";
import { createLogger } from "../lib/log.js";
import { createMailer } from "../lib/mail.js";
import { platformApiOn } from "../platform/organization.js";
import { serverVersion } from "../services.js";
import { nightCommand } from "../updates/night.js";

const cfg = loadConfigOrExit();
setDefaultLanguage(cfg.DEFAULT_LANGUAGE);
const sql = createSql(cfg.DATABASE_URL, 1);
let code = 1;
try {
  code = await nightCommand(process.argv.slice(2), {
    sql,
    version: serverVersion(),
    checking: cfg.UPDATE_CHECK,
    allowed: cfg.NIGHT_UPDATE,
    minAgeDays: cfg.NIGHT_UPDATE_MIN_AGE_DAYS,
    platformApi: platformApiOn(cfg),
    language: cfg.DEFAULT_LANGUAGE,
    mailer: createMailer(cfg),
    log: createLogger(cfg.LOG_LEVEL === "info" ? "warn" : cfg.LOG_LEVEL),
    print: (line) => console.log(line),
  });
} catch (err) {
  console.error(`updates failed: ${(err as Error).message}`);
} finally {
  await sql.end({ timeout: 5 });
}
process.exit(code);
