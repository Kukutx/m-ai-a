/**
 * Export: one assistant and everything it uses as a pack (docs/export-import.md). Addresses the server calls become
 * `address` inputs suggesting the address without its query string or user name; each request header becomes a
 * `secret` input with no value. The first export gives the assistant a pack id and each object a slug, kept as links,
 * so later exports write the same ones.
 */
import { PACK_FORMAT, PACK_FORMAT_VERSION, PACK_LIMITS, type PackInput, type PackSection } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { getAssistant } from "../db/store.js";
import { badRequest } from "../lib/errors.js";
import { ulid } from "../lib/ids.js";
import { compactSize, inputName, packChecksum, packText, slugify, suggestedAddress } from "./form.js";
import { dropStaleLinks, linksOf, lockLinks, writeLinks, type LinkRow } from "./links.js";
import {
  actionForm,
  addressKind,
  assistantForm,
  documentRefs,
  headerMaps,
  KIND,
  linkChecksum,
  mcpForm,
  playbookForm,
  readParts,
  sourceForm,
  suiteForm,
  widgetForm,
  type Form,
  type LinkKind,
  type Names,
  type Parts,
} from "./objects.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export interface Exported {
  /** The file's bytes. */
  text: string;
  checksum: string;
  packId: string;
  /** The assistant's name and the date, as a file name. */
  filename: string;
  counts: Record<string, number>;
}

/** What is beyond the limits of a pack, each with its count and limit; nothing when the assistant fits. */
export function overLimits(parts: Parts): { what: string; name: string | null; count: number; limit: number }[] {
  const out: { what: string; name: string | null; count: number; limit: number }[] = [];
  const check = (what: string, name: string | null, count: number, limit: number) => {
    if (count > limit) out.push({ what, name, count, limit });
  };
  check("widgets", null, parts.widgets.length, PACK_LIMITS.widgets);
  check("sources", null, parts.sources.length, PACK_LIMITS.sources);
  check("actions", null, parts.actions.length, PACK_LIMITS.actions);
  check("mcpServers", null, parts.mcpServers.length, PACK_LIMITS.mcpServers);
  check("playbooks", null, parts.playbooks.length, PACK_LIMITS.playbooks);
  check("evalSuites", null, parts.suites.length, PACK_LIMITS.evalSuites);
  for (const s of parts.suites) check("cases", s.name, s.cases.length, PACK_LIMITS.casesPerSuite);
  let answers = 0;
  for (const s of parts.sources) {
    const n = parts.answers.get(s.id)?.length ?? 0;
    answers += n;
    check("answers", s.name, n, PACK_LIMITS.answersPerSource);
  }
  check("answers", null, answers, PACK_LIMITS.answers);
  return out;
}

/** Slugs of the widgets, sources and suites: their links', else made from their names. */
function slugsOf<R extends { id: string; name: string }>(rows: R[], kind: LinkKind, links: LinkRow[], fallback: string): Map<string, string> {
  const own = links.filter((l) => l.kind === kind);
  const byObject = new Map(own.map((l) => [l.object_id, l.slug]));
  const taken = new Set(own.map((l) => l.slug));
  const out = new Map<string, string>();
  for (const r of rows) {
    const slug = byObject.get(r.id) ?? slugify(r.name, taken, fallback);
    taken.add(slug);
    out.set(r.id, slug);
  }
  return out;
}

/**
 * The section objects with their addresses and headers as inputs. Inputs are named after where they stand
 * (`source_servizi_url`, `action_order_status_authorization`), in a fixed order.
 */
function withInputs(sections: { section: PackSection; prefix: string; key: string; form: Form }[]): PackInput[] {
  const inputs: PackInput[] = [];
  const taken = new Set<string>();
  const add = (parts: string[]) => {
    const name = inputName(parts, taken);
    taken.add(name);
    return name;
  };
  for (const { section, prefix, key, form } of sections) {
    if (typeof form.url === "string") {
      const name = add([prefix, key, "url"]);
      const { suggested, incomplete } = suggestedAddress(form.url, addressKind(section, form));
      inputs.push({ name, type: "address", required: true, ...(suggested ? { suggested } : {}), ...(incomplete ? { incomplete: true } : {}) });
      form.url = `\${${name}}`;
    }
    for (const { headers } of headerMaps(section, form)) {
      for (const header of Object.keys(headers).sort()) {
        const name = add([prefix, key, header]);
        inputs.push({ name, type: "secret", required: false });
        headers[header] = `\${${name}}`;
      }
    }
  }
  return inputs;
}

/**
 * Exports the assistant, or null when the tenant has none with this id. An assistant beyond the limits of a pack is
 * refused (400 `too_many`, naming what is too many): nothing is cut. `audit` runs in the same transaction.
 */
export async function exportPack(
  sql: Sql,
  tenantId: string,
  assistantId: string,
  productVersion: string,
  audit?: (tx: Tx, done: Exported) => Promise<void>,
): Promise<Exported | null> {
  return sql.begin(async (tx) => {
    await lockLinks(tx, assistantId);
    const assistant = await getAssistant(tx, tenantId, assistantId);
    if (!assistant) return null;
    const parts = await readParts(tx, tenantId, assistant);
    const over = overLimits(parts);
    if (over.length) {
      throw badRequest(
        `too many to export: ${over.map((o) => `${o.count} ${o.what}${o.name ? ` in "${o.name}"` : ""} (at most ${o.limit})`).join(", ")}`,
        { reason: "too_many", items: over },
      );
    }
    await dropStaleLinks(tx, tenantId, assistantId);
    const links = await linksOf(tx, tenantId, assistantId);
    const packId = links.find((l) => l.kind === "assistant")?.pack_id ?? `pk_${ulid()}`;

    const widgetSlugs = slugsOf(parts.widgets, "widget", links, "widget");
    const sourceSlugs = slugsOf(parts.sources, "source", links, "source");
    const suiteSlugs = slugsOf(parts.suites, "eval_suite", links, "suite");
    const names: Names = {
      sources: sourceSlugs,
      actions: new Map(parts.actions.map((r) => [r.id, r.name])),
      mcpServers: new Map(parts.mcpServers.map((r) => [r.id, r.name])),
      playbooks: new Map(parts.playbooks.map((r) => [r.id, r.name])),
    };
    const docs = await documentRefs(tx, tenantId, parts.suites);

    const objects: { section: PackSection; id: string; slug: string; form: Form }[] = [
      ...parts.widgets.map((r) => ({ section: "widgets" as const, id: r.id, slug: widgetSlugs.get(r.id)!, form: widgetForm(r, widgetSlugs.get(r.id)!) })),
      ...parts.sources.map((r) => ({ section: "sources" as const, id: r.id, slug: sourceSlugs.get(r.id)!, form: sourceForm(r, sourceSlugs.get(r.id)!, parts.answers.get(r.id)) })),
      ...parts.playbooks.map((r) => ({ section: "playbooks" as const, id: r.id, slug: r.name, form: playbookForm(r) })),
      ...parts.actions.map((r) => ({ section: "actions" as const, id: r.id, slug: r.name, form: actionForm(r) })),
      ...parts.mcpServers.map((r) => ({ section: "mcpServers" as const, id: r.id, slug: r.name, form: mcpForm(r) })),
      ...parts.suites.map((r) => ({ section: "evalSuites" as const, id: r.id, slug: suiteSlugs.get(r.id)!, form: suiteForm(r, suiteSlugs.get(r.id)!, docs) })),
    ];
    const assistantResolved = assistantForm(assistant, names);
    // Checksums of the resolved forms (the address as suggested, header names): kept by the links.
    const linkRows = objects.map((o) => ({ kind: KIND[o.section], objectId: o.id, slug: o.slug, checksum: linkChecksum(o.section, o.form) }));

    const exported = objects.map((o) => ({ ...o, form: structuredClone(o.form) }));
    const bySlug = (a: { slug: string }, b: { slug: string }) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
    const prefixes: Partial<Record<PackSection, string>> = { sources: "source", actions: "action", mcpServers: "mcp" };
    const inputs = withInputs(
      (["sources", "actions", "mcpServers"] as const).flatMap((section) =>
        exported.filter((o) => o.section === section).sort(bySlug).map((o) => ({ section, prefix: prefixes[section]!, key: o.slug, form: o.form })),
      ),
    );
    const section = (s: PackSection) => exported.filter((o) => o.section === s).map((o) => o.form);
    const documents = Object.fromEntries(parts.sources.filter((s) => s.type === "manual").map((s) => [sourceSlugs.get(s.id)!, parts.documents.get(s.id) ?? 0]));
    const pack: Record<string, unknown> = {
      format: PACK_FORMAT,
      formatVersion: PACK_FORMAT_VERSION,
      minProductVersion: productVersion,
      requires: [],
      id: packId,
      name: assistant.name,
      description: "",
      version: null,
      inputs,
      assistant: assistantResolved,
      widgets: section("widgets"),
      sources: section("sources"),
      playbooks: section("playbooks"),
      actions: section("actions"),
      mcpServers: section("mcpServers"),
      evalSuites: section("evalSuites"),
      info: { documents },
    };
    // Every export can be imported: the file fits an admin request with room for the import's answers.
    const size = compactSize(pack);
    if (size > PACK_LIMITS.bytes) {
      throw badRequest(`the pack would be ${size} bytes, more than an import takes (${PACK_LIMITS.bytes}): it is not exported`, { reason: "too_large", maximum: PACK_LIMITS.bytes, size });
    }
    await writeLinks(tx, tenantId, assistantId, packId, linkChecksum("assistant", assistantResolved), linkRows);
    const day = new Date().toISOString().slice(0, 10);
    const done: Exported = {
      text: packText(pack),
      checksum: packChecksum(pack),
      packId,
      filename: `${slugify(assistant.name, new Set(), "assistant")}-${day}.json`,
      counts: {
        widgets: parts.widgets.length,
        sources: parts.sources.length,
        playbooks: parts.playbooks.length,
        actions: parts.actions.length,
        mcpServers: parts.mcpServers.length,
        evalSuites: parts.suites.length,
        inputs: inputs.length,
      },
    };
    if (audit) await audit(tx, done);
    return done;
  }) as Promise<Exported | null>;
}
