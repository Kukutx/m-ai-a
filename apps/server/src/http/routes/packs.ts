/**
 * Packs: export an assistant as one JSON document, and the dry run of an import (docs/export-import.md). Exporting
 * and importing are POSTs, so they need `config:write` like any change; the format's description is a read.
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import {
  ImportPlan,
  ImportRequest,
  Pack,
  PACK_FEATURES,
  PACK_FORMAT,
  PACK_FORMAT_VERSION,
  PACK_GUARDS,
  PACK_LEFT_OUT,
  PACK_LIMITS,
  PackFormatInfo,
} from "@m-ai-a/protocol";
import { badRequest, notFound } from "../../lib/errors.js";
import { exportPack } from "../../packs/exporter.js";
import { planImport } from "../../packs/plan.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import type { WidgetCache } from "../middleware.js";

const tid = (c: Context<AppEnv>) => c.get("tenantId");

/** Dry runs a tenant may ask for in a minute (the console asks again as an admin fills in the answers). */
const DRY_RUNS_PER_MINUTE = 60;
/** Exports a tenant may ask for in a minute (each reads the whole configuration). */
const EXPORTS_PER_MINUTE = 60;

let formatSchema: Record<string, unknown> | null = null;

export function packFormatInfo(version: string): PackFormatInfo {
  formatSchema ??= z.toJSONSchema(Pack, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  return {
    format: PACK_FORMAT,
    formatVersion: PACK_FORMAT_VERSION,
    productVersion: version,
    limits: { ...PACK_LIMITS },
    features: [...PACK_FEATURES],
    guards: PACK_GUARDS.map((g) => ({ ...g })),
    leftOut: Object.fromEntries(Object.entries(PACK_LEFT_OUT).map(([k, v]) => [k, [...v]])),
    schema: formatSchema,
  };
}

export function packRoutes(app: Hono<AppEnv>, s: Services, _widgets: WidgetCache): void {
  const A = "Admin";

  route(app, {
      method: "get", path: "/v1/admin/pack-format", tag: A, auth: "admin",
      summary: "The pack format: its JSON Schema, limits and safeguard fields",
      description: "What a pack file may hold (generated from the same types the import reads), the most it may hold, the features this version knows in `requires`, the fields an update keeps when the file is weaker, and the fields a pack leaves out because they belong to the installation.",
      response: { status: 200, schema: PackFormatInfo },
    },
    (c) => c.json(packFormatInfo(s.version)));

  route(app, {
      method: "post", path: "/v1/admin/assistants/{id}/export", tag: A, auth: "admin",
      summary: "Export an assistant and everything it uses as a pack",
      description:
        "One JSON document: the assistant, its widgets, sources (with the verified answers of answers sources), playbooks, actions, MCP servers and quality suites. " +
        "No secret is ever in it: each address the server calls is an `address` input whose suggestion never has a user name, query string or fragment, and is only the scheme and host for actions, MCP servers, api and suggestions sources (a key may hide in their path) (`incomplete` when something was left out), " +
        "each request header a `secret` input with no value. Allowed sites, daily budgets and whether a tool is on belong to the installation and are left out. " +
        "The first export gives the assistant a pack `id` and each widget, source and suite a slug, and later exports write the same ones; two exports of an unchanged assistant are the same bytes. " +
        "The checksum (SHA-256 of the file's one form without `info`) is in the `Pack-Checksum` header. An assistant beyond the limits of a pack is refused with 400 `too_many`, naming what is too many, and a file bigger than an import takes with 400 `too_large` (`maximum`, `size`): nothing is cut. " +
        `Up to ${EXPORTS_PER_MINUTE} exports a minute per organisation.`,
      response: { status: 200, schema: Pack, description: "The pack, as a file to download" },
    },
    async (c) => {
      await s.limiter.hit(`exports:${tid(c)}`, EXPORTS_PER_MINUTE, 60);
      const done = await exportPack(s.sql, tid(c), param(c, "id"), s.version);
      if (!done) throw notFound("assistant");
      // The audit entry (`assistants.export`) holds what was exported, never the file.
      c.set("auditChanges", { packId: done.packId, checksum: done.checksum, counts: done.counts });
      return c.body(done.text, 200, {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="${done.filename}"`,
        "pack-checksum": done.checksum,
        "cache-control": "no-store",
      });
    });

  route(app, {
      method: "post", path: "/v1/admin/imports", tag: A, auth: "admin",
      summary: "Import a pack: the dry run",
      description:
        "Without `apply`, a dry run: it writes nothing to the configuration and calls nothing outside (no address is read, no model asked). " +
        "It returns the file's checksum and what it was matched with; blockers with stable codes and their place in the file; each object with its decision, the fields that change, " +
        "the rows added, unchanged, updated and kept, and its flags (`changed_here`, `shared`, `will_be_off`, `address_differs`, `safeguard_kept`, `safeguard_off`, `rows_kept`, `header_missing`); " +
        "what the target uses and the file lacks; warnings; every outside address by host; the inputs still needed; what to set by hand; and `state`, which an apply names. " +
        `Up to ${DRY_RUNS_PER_MINUTE} dry runs a minute per organisation.`,
      body: ImportRequest, response: { status: 200, schema: ImportPlan },
    },
    async (c, { body }) => {
      await s.limiter.hit(`imports:${tid(c)}`, DRY_RUNS_PER_MINUTE, 60);
      // Step 4 of the build (apply, runs, audit) answers `apply: true`; until then it is refused, never taken for a dry run.
      if (body.apply) throw badRequest("this version only runs the dry run of an import: send the request without apply", { reason: "apply_unavailable" });
      const plan = await planImport({ sql: s.sql, models: s.models, version: s.version }, tid(c), body);
      // Never the request body: it holds the file and the answers, secrets included.
      c.set("auditChanges", { dryRun: true, mode: plan.mode, assistantId: plan.assistantId, packId: plan.pack.id, checksum: plan.pack.checksum });
      return c.json(plan);
    });
}
