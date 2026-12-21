/**
 * Updates of the installation (1.0.55): whether a newer version of the product is published, with its notes for
 * customers and the command that updates this installation. Owners and admins (settings), and only where an
 * organisation may change the installation's settings (its only one, no platform operator): elsewhere the operator
 * updates the server, and organisations are not told.
 */
import { UpdatesView } from "@m-ai-a/protocol";
import { tenantMayChangeInstance } from "../../lib/instanceSettings.js";
import { availableUpdate, readUpdateCheck, updateCommand } from "../../updates/releases.js";
import { route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import type { Hono } from "hono";

export function updatesRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql, cfg } = s;
  const platformApi = !!cfg.PLATFORM_ADMIN_TOKEN;

  route(app, {
      method: "get", path: "/v1/admin/settings/updates", tag: "Admin", summary: "Updates of this installation",
      description:
        "The version the server runs and, when the product has published a newer one, that version with the notes for " +
        "customers of the versions in between (newest first, «Prima di aggiornare» included) and the command that updates " +
        "this installation (`command`, from the server's UPDATE_COMMAND; null when none is set). The server asks the " +
        "product's public releases at most once a day (UPDATE_CHECK, UPDATE_CHECK_URL) and sends nothing but its version. " +
        "`available` is null when there is no newer version, the check is off or failed, or the installation is `shared` " +
        "(several organisations, or a platform operator): then its operator updates it.",
      auth: "admin", response: { status: 200, schema: UpdatesView },
    },
    async (c) => {
      const shared = !(await tenantMayChangeInstance(sql, platformApi));
      const check = cfg.UPDATE_CHECK ? await readUpdateCheck(sql) : null;
      const found = shared ? null : availableUpdate(check, s.version);
      const body: UpdatesView = {
        version: s.version,
        checking: cfg.UPDATE_CHECK,
        checkedAt: check?.checkedAt ?? null,
        available: found && { ...found, command: updateCommand(cfg.UPDATE_COMMAND, found.version) },
        shared,
      };
      c.header("Cache-Control", "no-store");
      return c.json(body);
    });
}
