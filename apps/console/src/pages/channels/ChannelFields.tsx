/**
 * A connection's fields, drawn from its adapter's list (GET /v1/admin/channels/adapters), so a new adapter needs no
 * code here (views/channels.js settingRows): secrets write-only, a value the server made shown only when asked,
 * values the server read shown as they are, choices in words, fields used with one choice of another shown only
 * then, and those rarely changed folded under «Advanced settings». An address moved to another site says first which
 * saved secrets it clears.
 */
import * as React from "react";
import type { ChannelAdapterInfo, ChannelConnection, ChannelField } from "@m-ai-a/protocol";
import { useI18n } from "@m-ai-a/ui/i18n";
import { api } from "../../session/api";
import { Advanced, CheckField } from "../../shell/form";
import { fieldId, SelectField, TextField, type Refused } from "../../shell/formFields";
import { choiceText, fieldText, optionalLabel, originOf } from "./channelWords";
import { clearedBy, editable, shownNow, type ChannelForm } from "./channelForm";
import { GeneratedValue, NOT_SIGN_IN, Readout, SECRET_INPUT } from "./parts";

export const FORM = "channel";

/** A field's help, with the provider's page that says where to find the value. */
function Hint({ help, url }: { help: string | null; url?: string | null | undefined }) {
  const { t } = useI18n();
  if (!url) return help ? <>{help}</> : null;
  return (
    <>
      {help ? `${help} ` : null}
      <a href={url} target="_blank" rel="noopener" className="text-primary underline underline-offset-4">
        {t("Where to find it")}
        <span className="sr-only"> {t("(opens in a new tab)")}</span>
      </a>
    </>
  );
}

interface Props {
  adapter: ChannelAdapterInfo;
  /** The saved connection; null before the channel is connected. */
  saved: ChannelConnection | null;
  form: ChannelForm;
  setSetting: (name: string, value: string | boolean) => void;
  setSecret: (name: string, value: string) => void;
  write: boolean;
  refused: Refused;
  /** Changes after each save, which may make generated values anew: they are hidden again. */
  savedAt: unknown;
}

export function ChannelFields({ adapter, saved, form, setSetting, setSecret, write, refused, savedAt }: Props) {
  const { t } = useI18n();
  const missing = new Set(saved?.missing ?? []);
  const row = (f: ChannelField): React.ReactNode => {
    if (!shownNow(f, form)) return null;
    const [label, help] = fieldText(t, f);
    const hint = <Hint help={help} url={f.helpUrl} />;
    const needed = f.required || missing.has(f.name);
    // As everywhere in the console (GOV.UK), only a field that may be left empty says so; a required one says it on
    // its control (aria-required). Error texts name the field alone.
    const name = needed ? label : optionalLabel(t, f);
    if (f.kind === "secret") {
      const isSaved = Boolean(saved?.secrets?.[f.name]);
      // A required secret not saved yet is asked for by the browser on saving, on its field; a saved one's empty box keeps it.
      const askNow = f.required && !f.onlyWith && !isSaved;
      // Write-only: the saved value is never shown, only that there is one (to those who only read, in words).
      if (!write)
        return (
          <div key={f.name} className="flex flex-col gap-1">
            <p className="text-sm font-medium">{label}</p>
            <p className="text-sm">{isSaved ? t("saved") : t("Not set")}</p>
          </div>
        );
      return (
        <TextField
          key={f.name}
          form={FORM}
          path={`secrets.${f.name}`}
          label={name}
          {...SECRET_INPUT}
          aria-required={needed || undefined}
          required={askNow}
          placeholder={isSaved ? "••••••••" : ""}
          value={form.secrets[f.name] ?? ""}
          onChange={(v) => setSecret(f.name, v)}
          hint={
            isSaved ? (
              <>
                {t("Saved: leave empty to keep it.")} {hint}
              </>
            ) : (
              hint
            )
          }
          refused={refused}
        />
      );
    }
    if (f.kind === "generated") {
      // Only for those who may change the channel, and only when asked: the server gives it out on its own call.
      if (!f.shown || !write || !saved) return null;
      return (
        <GeneratedValue
          key={f.name}
          label={label}
          hint={hint}
          hideKey={savedAt}
          reveal={async () => (await api<{ generated: Record<string, string> }>(`/v1/admin/widgets/${encodeURIComponent(saved.widgetId)}/channel/reveal`, { method: "POST" })).generated[f.name] ?? ""}
        />
      );
    }
    if (f.kind === "readonly") {
      const v = saved?.settings?.[f.name];
      return v === null || v === undefined || v === "" ? null : <Readout key={f.name} label={label} value={String(v)} hint={hint} copy={false} />;
    }
    if (!editable(f)) return null;
    if (f.kind === "boolean")
      return (
        <CheckField
          key={f.name}
          id={fieldId(FORM, `settings.${f.name}`)}
          label={label}
          hint={hint}
          checked={form.settings[f.name] === true}
          onChange={(v) => setSetting(f.name, v)}
          disabled={!write}
        />
      );
    if (f.kind === "choice")
      return (
        <SelectField
          key={f.name}
          form={FORM}
          path={`settings.${f.name}`}
          label={name}
          value={String(form.settings[f.name] ?? "")}
          onChange={(v) => setSetting(f.name, v)}
          options={(f.options ?? []).map((o) => [o, choiceText(t, f.name, o)] as const)}
          disabled={!write}
          aria-required={needed || undefined}
          hint={hint}
          refused={refused}
        />
      );
    return (
      <div key={f.name} className="flex flex-col gap-2">
        <TextField
          form={FORM}
          path={`settings.${f.name}`}
          label={name}
          {...NOT_SIGN_IN}
          type={f.kind === "number" ? "number" : f.kind === "url" ? "url" : "text"}
          inputMode={f.kind === "number" ? "numeric" : f.kind === "url" ? "url" : undefined}
          min={f.kind === "number" ? 0 : undefined}
          dir={f.kind === "url" || f.kind === "number" ? "ltr" : undefined}
          aria-required={needed || undefined}
          readOnly={!write}
          value={String(form.settings[f.name] ?? "")}
          onChange={(v) => setSetting(f.name, v)}
          hint={hint}
          refused={refused}
        />
        {f.kind === "url" && write ? <MovedWarning adapter={adapter} saved={saved} field={f} value={String(form.settings[f.name] ?? "")} /> : null}
      </div>
    );
  };
  const plain = adapter.fields.filter((f) => !f.advanced).map(row);
  const advanced = adapter.fields.filter((f) => f.advanced).map(row).filter(Boolean);
  // A field still to fill in, or refused, among the advanced ones opens the fold.
  const advancedOpen = adapter.fields.some((f) => f.advanced && (missing.has(f.name) || refused.has(`settings.${f.name}`) || refused.has(`secrets.${f.name}`)));
  return (
    <>
      {plain}
      {advanced.length ? <Advanced refused={advancedOpen}>{advanced}</Advanced> : null}
    </>
  );
}

/** An address moved to another site: the saved secrets sent there are cleared on saving unless typed again (said first). */
function MovedWarning({ adapter, saved, field, value }: { adapter: ChannelAdapterInfo; saved: ChannelConnection | null; field: ChannelField; value: string }) {
  const { t } = useI18n();
  const cleared = clearedBy(adapter, saved, field);
  const before = originOf(String(saved?.settings?.[field.name] ?? field.default ?? ""));
  const now = originOf(value.trim() || String(field.default ?? ""));
  const moved = cleared.length > 0 && now !== before;
  return (
    <p className="text-sm text-attention empty:hidden" aria-live="polite">
      {moved ? t("With this address, these saved secrets are cleared unless you enter them again now: {0}.", cleared.map((x) => fieldText(t, x)[0]).join(", ")) : null}
    </p>
  );
}
