/** The organization's first steps and the installation's examples (examples/setup.ts), as both consoles show them. */
import type { Context, Hono } from "hono";
import { RemovedExamples, RemoveExamplesQuery, SetupState } from "@m-ai-a/protocol";
import { keepExamples } from "../../examples/marks.js";
import { removeExamples, setupState } from "../../examples/setup.js";
import { healthDeps } from "../../platform/health.js";
import { actorName, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import type { WidgetCache } from "../middleware.js";

const tid = (c: Context<AppEnv>) => c.get("tenantId");

export function setupRoutes(app: Hono<AppEnv>, s: Services, widgets: WidgetCache): void {
  const A = "Admin";
  route(app, {
      method: "get", path: "/v1/admin/setup", tag: A, summary: "The organization's first steps",
      description:
        "Each step with `done`, read from what is there: `account` (an owner or administrator has signed in), `model` (a language model is connected for an assistant), `knowledge` (documents), " +
        "`assistant`, `website` (a widget is allowed on a site: not this computer, not this server's own address, every site only once visitors use it; without a site a channel that is on, and then `channel: true`; `left`: how many blocking items the readiness check of the first such widget not ready, `widgetId`, has open), `privacy` (every such widget or channel has a privacy notice; `widgetId`: the first without), " +
        "`team` (two people answer, or whoever answers is told: a device with alerts, the office e-mail, a webhook for `handoff.requested`; or, with `notNeeded: true`, no assistant offers a person), `questions` (one was asked). " +
        "What the installation made by itself to try the product (the first setup's source, assistant and widget, the example sites) never counts while nobody changed it and no stranger uses it: in the lists it has `example: true`. " +
        "A widget is in use from its first conversation on a later day (UTC) than the first one, or handed to a person; its assistant and that assistant's sources with it. " +
        "`inUse`: visitors already write on a site or a channel of the organization's, and the consoles show the steps no more. " +
        "For owners, `examples` says what DELETE /v1/admin/examples would remove now, with how many conversations since when and how many past test runs, what stays because something else needs it (`by`: its name), and `offered`: false once the organization chose to keep them.",
      auth: "admin", response: { status: 200, schema: SetupState },
    },
    async (c) => {
      const actor = c.get("actor");
      const models = s.models.forTenant(tid(c));
      return c.json(await setupState({ sql: s.sql, publicBaseUrl: s.cfg.PUBLIC_BASE_URL, languageModel: (alias) => models.hasLanguageModel(alias), mail: s.mailer.configured, readiness: healthDeps(s).readiness }, tid(c), { mayRemove: actor.owner, sites: actor.widgetScope ?? null }));
    });

  route(app, {
      method: "delete", path: "/v1/admin/examples", tag: A, summary: "Remove the installation's examples",
      description:
        "Removes `examples.remove` of GET /v1/admin/setup, with the conversations held on those widgets, all or nothing. `revision` is the one read there: when anything of the list changed since " +
        "(an item somebody saved or uses, another conversation, one handed to a person), 409 with `reason: changed` and nothing is removed.",
      auth: "admin", owner: "widgets.delete", query: RemoveExamplesQuery, response: { status: 200, schema: RemovedExamples },
    },
    async (c, { query }) => {
      const removed = await removeExamples(s.sql, tid(c), query.revision, actorName(c));
      for (const x of removed) if (x.kind === "widget") widgets.invalidate(x.id);
      c.set("auditChanges", { removed: removed.map((x) => x.name) });
      return c.json({ removed });
    });

  route(app, {
      method: "post", path: "/v1/admin/examples/keep", tag: A, summary: "Keep the installation's examples",
      description: "They stay, marked as examples, and `examples.offered` is false from now on.",
      auth: "admin", owner: "widgets.delete", response: { status: 204 },
    },
    async (c) => {
      await keepExamples(s.sql, tid(c));
      return c.body(null, 204);
    });
}
