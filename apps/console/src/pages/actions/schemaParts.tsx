/**
 * A tool's texts and input fields as the AI model reads them (views/mcp.js verbatim, inputFields): shared by the test
 * of an action and the tools of an MCP server.
 */
import * as React from "react";
import { useI18n } from "@m-ai-a/ui/i18n";
import { formats } from "../../format";
import { schemaFields } from "./formState";

/**
 * A text as its author wrote it (its spaces and line breaks show), with long runs folded into a marker that says how
 * many there were: 3 or more empty lines, 10 or more spaces or tabs. So text after them stays in view, and nothing can
 * hide far below or far to the side. Blank is any white space but the line feed.
 */
export function Verbatim({ text }: { text: string }) {
  const { t, lang } = useI18n();
  const num = formats(lang).num;
  const out: React.ReactNode[] = [];
  let at = 0;
  let i = 0;
  for (const m of text.matchAll(/\n(?:[^\S\n]*\n){3,}|[^\S\n]{10,}/g)) {
    out.push(text.slice(at, m.index));
    const run = m[0];
    const lines = (run.match(/\n/g)?.length ?? 0) - 1;
    const label = lines > 0 ? t("[{0} empty lines]", num(lines)) : run.includes("\t") ? t("[{0} spaces and tabs]", num(run.length)) : t("[{0} spaces]", num(run.length));
    out.push(
      lines > 0 ? "\n" : " ",
      <span key={i++} className="rounded-xs bg-muted px-1 text-muted-foreground">
        {label}
      </span>,
      lines > 0 ? "\n" : " ",
    );
    at = (m.index ?? 0) + run.length;
  }
  out.push(text.slice(at));
  return <>{out.filter((x) => x !== "")}</>;
}

/** A schema's input fields as a list, open, with its JSON folded away under it. */
export function InputFields({ schema, heading }: { schema: unknown; heading: string }) {
  const { t } = useI18n();
  const fields = schemaFields(schema);
  const own = (schema as { description?: unknown } | null)?.description;
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="font-semibold text-heading">{heading}</p>
      {typeof own === "string" && own ? (
        <p className="break-words whitespace-pre-wrap" dir="auto">
          <Verbatim text={own} />
        </p>
      ) : null}
      {fields.length ? (
        <ul className="flex flex-col gap-1.5">
          {fields.map((f) => (
            <li key={f.path} dir="auto" className="break-words">
              <code className="font-mono">{f.path}</code>
              <span className="text-muted-foreground">{[f.type, f.required ? t("required") : null, f.def !== null ? t("default {0}", f.def) : null].filter(Boolean).map((x) => ` · ${x}`).join("")}</span>
              {f.description ? (
                <span className="block whitespace-pre-wrap text-muted-foreground">
                  <Verbatim text={f.description} />
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{t("No input fields.")}</p>
      )}
      <details>
        <summary className="cursor-pointer py-1 text-muted-foreground">{t("Input schema (JSON)")}</summary>
        <pre className="mt-1 max-h-64 overflow-auto rounded-md border bg-muted p-3 font-mono text-xs break-words whitespace-pre-wrap">{JSON.stringify(schema ?? {}, null, 2)}</pre>
      </details>
    </div>
  );
}
