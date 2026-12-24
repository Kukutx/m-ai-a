/**
 * Updates of the installation (1.0.55): whether a newer version of the product is published, with its notes for
 * customers and the command that updates this installation. Owners and admins (settings), and only where an
 * organisation may change the installation's settings (its only one, no platform operator): elsewhere the operator
 * updates the server, and organisations are not told.
 */
import { NightUpdatePatch, UpdatesView } from "@m-ai-a/protocol";
import type { Context, Hono } from "hono";
import { forbidden } from "../../lib/errors.js";
import { tenantMayChangeInstance } from "../../lib/instanceSettings.js";
import { platformApiOn } from "../../platform/organization.js";
import { hostAskedAt, nightWaiting, readNightRun, readNightSetting, writeNightSetting } from "../../updates/night.js";
import { availableUpdate, readUpdateCheck, updateCommand } from "../../updates/releases.js";
import { actorName, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

export function updatesRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql, cfg } = s;
  const platformApi = platformApiOn(cfg);

  async function view(c: Context<AppEnv>) {
    const shared = !(await tenantMayChangeInstance(sql, platformApi));
    const check = cfg.UPDATE_CHECK ? await readUpdateCheck(sql) : null;
    const found = shared ? null : availableUpdate(check, s.version);
    const setting = await readNightSetting(sql);
    const lastRun = await readNightRun(sql);
    const waiting = nightWaiting({ allowed: cfg.NIGHT_UPDATE, minAgeDays: cfg.NIGHT_UPDATE_MIN_AGE_DAYS, setting, shared, checking: cfg.UPDATE_CHECK, check, version: s.version, lastRun, now: new Date() });
    const body: UpdatesView = {
      version: s.version,
      checking: cfg.UPDATE_CHECK,
      checkedAt: check?.checkedAt ?? null,
      available: found && { ...found, command: updateCommand(cfg.UPDATE_COMMAND, found.version) },
      shared,
      night: { ...setting, editable: !shared, allowed: cfg.NIGHT_UPDATE, lastRun, hostAskedAt: await hostAskedAt(sql), waiting },
    };
    c.header("Cache-Control", "no-store");
    return c.json(body);
  }

  route(app, {
      method: "get", path: "/v1/admin/settings/updates", tag: "Admin", summary: "Updates of this installation",
      description:
        "The version the server runs and, when the product has published a newer one, that version with the notes for " +
        "customers of the versions in between (newest first, «Prima di aggiornare» included) and the command that updates " +
        "this installation (`command`, from the server's UPDATE_COMMAND; null when none is set). The server asks the " +
        "product's public releases at most once a day (UPDATE_CHECK, UPDATE_CHECK_URL) and sends nothing but its version. " +
        "`available` is null when there is no newer version, the check is off or failed, or the installation is `shared` " +
        "(several organisations, or a platform operator): then its operator updates it. `night`: the nightly update " +
        "(PATCH), its last run and, 1.0.59, the version that waits until it has been out long enough (`waiting`).",
      auth: "admin", response: { status: 200, schema: UpdatesView },
    },
    async (c) => view(c));

  route(app, {
      method: "patch", path: "/v1/admin/settings/updates", tag: "Admin", summary: "Change the nightly update",
      description:
        "«Aggiorna automaticamente di notte», off by default and allowed only when whoever runs the server set " +
        "NIGHT_UPDATE=true (`night.allowed`): `enabled`, and the window `from`–`to` (HH:MM; a start later " +
        "than the end crosses midnight) on the clock of `timeZone` (IANA, needed to turn it on). The server only records " +
        "them: the host's update script (deploy/single-server/night-upgrade.sh, run by cron) reads them and updates in the " +
        "window to a newer version found by the daily check, with a backup first, and the owners and admins receive the " +
        "outcome by e-mail. 400 with `reason` `time_zone_unknown`, `time_zone_missing` or `window_empty`; 403 with " +
        "`reason: \"host_not_allowed\"` when turning it on (from off) without NIGHT_UPDATE (turning it off and the window " +
        "are always accepted), or `\"platform_operator\"` or `\"shared_installation\"` as for the console's theme.",
      auth: "admin", body: NightUpdatePatch, response: { status: 200, schema: UpdatesView },
    },
    async (c, { body }) => {
      if (platformApi) throw forbidden("the platform operator updates this installation", { reason: "platform_operator" });
      // Only turning it on: where it is on and the host withdrew its consent, the window can still change (the host's
      // script does nothing then) and it can be turned off.
      if (body.enabled === true && !cfg.NIGHT_UPDATE && !(await readNightSetting(sql)).enabled) {
        throw forbidden("whoever runs the server allows the nightly update with NIGHT_UPDATE=true", { reason: "host_not_allowed" });
      }
      const saved = await writeNightSetting(sql, body, { name: actorName(c), tenantId: c.get("tenantId") });
      if (!saved) throw forbidden("this installation is shared by several organisations: its operator updates it", { reason: "shared_installation" });
      return view(c);
    });
}
