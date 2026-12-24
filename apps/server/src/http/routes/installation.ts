/**
 * The installation's language and the organization's name (1.0.55): asked once by the console on a new installation
 * (its first run), and changeable afterwards in the same place. Under /settings, so `security:manage` (owners and
 * admins); like the vendor details, a tenant changes them only while it is the installation's only one and the
 * platform API is off. Audited as `settings.installation`.
 */
import type { Context, Hono } from "hono";
import { InstallationInput, InstallationView } from "@m-ai-a/protocol";
import { badRequest, forbidden } from "../../lib/errors.js";
import { installationView, setUpInstallation } from "../../lib/installation.js";
import { platformApiOn } from "../../platform/organization.js";
import { actorName, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const tid = (c: Context<AppEnv>) => c.get("tenantId");

export function installationRoutes(app: Hono<AppEnv>, s: Services): void {
  const A = "Admin";
  const platformApi = platformApiOn(s.cfg);
  route(app, {
      method: "get", path: "/v1/admin/settings/installation", tag: A, summary: "The installation's language and the organization's name",
      description:
        "`firstRun` is true on a new installation until they are set (the console then asks them once); false on an installation that ran " +
        "before 1.0.55. `language` is the installation's: the one chosen here, else `DEFAULT_LANGUAGE`. `editable` is false when the platform " +
        "API is on or the installation has more than one organization.",
      auth: "admin", response: { status: 200, schema: InstallationView },
    },
    async (c) => c.json(await installationView(s.sql, tid(c), platformApi)));

  route(app, {
      method: "put", path: "/v1/admin/settings/installation", tag: A, summary: "Set the installation's language and the organization's name",
      description:
        "Ends the first run. `language` is one of the server's languages (`languages` in the GET); it becomes the last fallback of every " +
        "text, the language of new assistants and widgets and of the console's e-mails, and the console's when neither a saved choice nor " +
        "the browser gives one it has. On the first run only, texts `seed` wrote in another language and nobody changed since (the first " +
        "assistant's, the demo widget's name and language, the demo source's name and pages) are written again in the new one. " +
        "403 with `reason: \"platform_operator\"` when the platform API is on; 403 with `reason: \"shared_installation\"` when the installation " +
        "has more than one organization; 400 with `reason: \"language_code\"` for a language the server does not have.",
      auth: "admin", body: InstallationInput, response: { status: 200, schema: InstallationView },
    },
    async (c, { body }) => {
      if (platformApi) throw forbidden("the platform operator manages this installation's language", { reason: "platform_operator" });
      const view = await installationView(s.sql, tid(c), platformApi);
      if (!view.languages.some((l) => l.code === body.language))
        throw badRequest("invalid request", [{ path: "language", message: `one of ${view.languages.map((l) => l.code).join(", ")}`, code: "custom", reason: "language_code" }]);
      const saved = await setUpInstallation(s.ingest, tid(c), body, { name: actorName(c), tenantId: tid(c) });
      if (!saved) throw forbidden("the installation's language is shared by every organisation on it: its operator sets it", { reason: "shared_installation" });
      return c.json(await installationView(s.sql, tid(c), platformApi));
    });
}
