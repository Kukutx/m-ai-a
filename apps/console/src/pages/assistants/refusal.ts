/**
 * A save of an assistant refused, in words: the console's error words, and what only this form says (lib/ui.js GONE):
 * an item it lists that was deleted meanwhile, named as its box names it (the form then unticks it), an official
 * website the server does not take, and a model type that no longer exists.
 */
import { msg, type I18n } from "@m-ai-a/ui/i18n";
import { ApiError } from "../../session/api";
import { errorWords, type ErrorWords } from "../../shell/ErrorNotice";
import { listOf } from "../../words";

/** The lists of items an assistant uses, by their path in the API: the words for one item deleted, and for several. */
const GONE: Record<string, { reason: string; one: string; many: string }> = {
  sourceIds: { reason: "unknown_source", one: msg("The source “{0}” was deleted meanwhile: it is no longer ticked. Save again."), many: msg("These sources were deleted meanwhile: {0}. They are no longer ticked. Save again.") },
  actionIds: { reason: "unknown_action", one: msg("The action “{0}” was deleted meanwhile: it is no longer ticked. Save again."), many: msg("These actions were deleted meanwhile: {0}. They are no longer ticked. Save again.") },
  mcpServerIds: { reason: "unknown_mcp_server", one: msg("The MCP server “{0}” was deleted meanwhile: it is no longer ticked. Save again."), many: msg("These MCP servers were deleted meanwhile: {0}. They are no longer ticked. Save again.") },
  playbookIds: { reason: "unknown_playbook", one: msg("The playbook “{0}” was deleted meanwhile: it is no longer ticked. Save again."), many: msg("These playbooks were deleted meanwhile: {0}. They are no longer ticked. Save again.") },
};

type Issue = { path?: string; reason?: string; missing?: unknown };

export interface Refusal extends ErrorWords {
  /** The ids of deleted items, by list: the form unticks them. */
  gone: Record<string, string[]>;
}

/**
 * The words of a refused save. `labels`: the form's names of its fields by API path; `nameOf`: an item's name in the
 * form's lists, or null when the form has none (it was deleted before the lists were read).
 */
export function refusalWords(w: Pick<I18n, "t" | "lang">, err: unknown, labels: Readonly<Record<string, string>>, nameOf: (path: string, id: string) => string | null): Refusal {
  const { t, lang } = w;
  const base = errorWords(w, err, labels);
  const gone: Record<string, string[]> = {};
  if (!(err instanceof ApiError) || err.code !== "bad_request") return { ...base, gone };
  const details = err.details as unknown;
  // A model type the server no longer has (removed under AI models while the form was open).
  if (details && typeof details === "object" && !Array.isArray(details) && Array.isArray((details as { aliases?: unknown }).aliases)) {
    const text = t("{0}: this type is no longer available. Choose another.", labels.modelAlias ?? t("Model type"));
    return { text, technical: base.technical, fields: [{ path: "modelAlias", text }], gone };
  }
  if (!Array.isArray(details)) return { ...base, gone };
  const fields = base.fields.map((f) => ({ ...f }));
  for (const d of details as Issue[]) {
    const path = d.path ?? "";
    const field = fields.find((f) => f.path === path);
    if (!field) continue;
    const list = GONE[path];
    if (list && d.reason === list.reason && Array.isArray(d.missing)) {
      const ids = d.missing.map(String);
      gone[path] = ids;
      const named = ids.map((id) => nameOf(path, id)).filter((n): n is string => n !== null);
      field.text = named.length === 1 ? t(list.one, named[0]) : named.length ? t(list.many, listOf(lang, named.map((n) => t("“{0}”", n)))) : t("{0}: an item of this list was deleted meanwhile. It is no longer ticked: save again.", labels[path] ?? path);
      continue;
    }
    const domain = /^officialSources\.domains\.(\d+)$/.exec(path);
    if (domain) {
      const f = t("{0}, line {1}", labels["officialSources.domains"] ?? t("Official websites"), Number(domain[1]) + 1);
      field.text =
        d.reason === "official_domain_platform"
          ? t("{0}: anyone can have a site there, so it is not an official website.", f)
          : d.reason === "official_domain_public_suffix"
            ? t("{0}: this is an ending under which anyone can register a name. Write the site's own address, such as comune.example.it.", f)
            : t("{0}: not a website on the public internet.", f);
    }
  }
  return { text: [...new Set(fields.map((f) => f.text))].join("\n"), technical: base.technical, fields, gone };
}
