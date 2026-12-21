/**
 * How long conversations are kept (owners only), the daily token budget of each widget and the weekly digest
 * (PATCH /settings, the fields changed). The period is a choice of common lengths (90 to 180 days advised), or another
 * number of days; the data-protection officer decides it for each organisation, so nothing is chosen for them.
 */
import * as React from "react";
import type { TenantSettings } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Field, FieldDescription, FieldError, FieldLabel } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Switch } from "@m-ai-a/ui/components/switch";
import { useI18n } from "@m-ai-a/ui/i18n";
import { TriangleAlert } from "lucide-react";
import { formats } from "../../format";
import { fieldId, type Refused } from "../../shell/formFields";
import { dataBody, dataFormOf, keptForever, RETENTION_CHOICES, retentionChoice, type DataForm } from "./model";
import { FormEnd, onSubmit, readFrom, useFormSave } from "./parts";
import { useEditor } from "./useEditor";

const FORM = "data";
/** The largest budget the server keeps (a 32-bit integer). */
const MAX_TOKEN_BUDGET = 2_147_483_647;

export function DataUsage({ settings, owner, queryKey, onDirty }: { settings: TenantSettings; owner: boolean; queryKey: readonly unknown[]; onDirty: (dirty: boolean) => void }) {
  const { t, plural, lang } = useI18n();
  const f = formats(lang);
  const editor = useEditor(settings, dataFormOf);
  const container = React.useRef<HTMLFormElement>(null);
  const s = useFormSave<DataForm, TenantSettings>({
    editor,
    form: FORM,
    path: "/v1/admin/settings",
    body: (opened, typed, revision) => dataBody(opened, typed, owner, revision),
    queryKey,
    read: readFrom<TenantSettings>("/v1/admin/settings"),
    container,
  });
  React.useEffect(() => onDirty(editor.dirty), [editor.dirty]);
  const form = editor.form;
  const defaults = settings.serverDefaults;
  const days = (n: number) => plural(n, "{0} day", "{0} days");
  // "Another period" stays chosen while its number is typed, also when it is one of the listed ones.
  const [other, setOther] = React.useState(() => retentionChoice(form.retentionDays) === "other");
  React.useEffect(() => {
    if (!editor.dirty) setOther(retentionChoice(editor.opened.retentionDays) === "other");
  }, [editor.opened]);
  const choice = other ? "other" : retentionChoice(form.retentionDays);
  const forever = keptForever(form, defaults?.retentionDays);

  return (
    <form ref={container} id="settings-data" className="flex flex-col gap-6" onSubmit={onSubmit(s.save)}>
      <div className="grid gap-6 xl:grid-cols-2">
        <Field data-invalid={s.refused.has("retentionDays") ? true : undefined}>
          <FieldLabel htmlFor={fieldId(FORM, "retentionDays-choice")}>{t("Delete conversations after")}</FieldLabel>
          <NativeSelect
            id={fieldId(FORM, "retentionDays-choice")}
            className="w-full"
            disabled={!owner}
            value={choice}
            aria-describedby={`${fieldId(FORM, "retentionDays")}-hint${forever ? " settings-retention-forever" : ""}`}
            onChange={(e) => {
              const v = e.target.value;
              setOther(v === "other");
              if (v === "other") editor.set({ retentionDays: form.retentionDays || String(defaults?.retentionDays ?? 90) });
              else editor.set({ retentionDays: v });
            }}
          >
            <NativeSelectOption value="">{defaults?.retentionDays ? t("Server default ({0})", days(defaults.retentionDays)) : t("Keep forever")}</NativeSelectOption>
            {RETENTION_CHOICES.map((n) => (
              <NativeSelectOption key={n} value={String(n)}>
                {days(n)}
              </NativeSelectOption>
            ))}
            <NativeSelectOption value="other">{t("Another period…")}</NativeSelectOption>
          </NativeSelect>
          {choice === "other" ? (
            <div className="flex items-center gap-2">
              <Input
                id={fieldId(FORM, "retentionDays")}
                name="retentionDays"
                type="number"
                inputMode="numeric"
                min={1}
                max={3650}
                step={1}
                required
                disabled={!owner}
                className="w-32"
                value={form.retentionDays}
                onChange={(e) => editor.set({ retentionDays: e.target.value })}
                aria-describedby={s.refused.has("retentionDays") ? `${fieldId(FORM, "retentionDays")}-error` : undefined}
                aria-invalid={s.refused.has("retentionDays") ? true : undefined}
              />
              <label htmlFor={fieldId(FORM, "retentionDays")} className="text-sm text-muted-foreground">
                {t("days (1 to 3,650)")}
              </label>
            </div>
          ) : null}
          <FieldDescription id={`${fieldId(FORM, "retentionDays")}-hint`}>
            {owner
              ? t("Conversations not used for this long are deleted for good, with their messages and files. 90 to 180 days is the usual advice.")
              : t("Only an Owner can change how long conversations are kept.")}
          </FieldDescription>
          {s.refused.get("retentionDays") ? <FieldError id={`${fieldId(FORM, "retentionDays")}-error`} role={undefined}>{s.refused.get("retentionDays")}</FieldError> : null}
          {forever ? (
            <Alert variant="warning" id="settings-retention-forever">
              <TriangleAlert aria-hidden="true" />
              <AlertDescription>
                {owner
                  ? t("Conversations are kept forever: set a retention period.")
                  : t("Conversations are never deleted. Personal data should not be kept longer than needed (GDPR): ask an Owner to set a retention period.")}
              </AlertDescription>
            </Alert>
          ) : null}
        </Field>
        <BudgetField form={form} set={editor.set} refused={s.refused} placeholder={defaults?.dailyTokenBudget ? t("Server default: {0}", f.num(defaults.dailyTokenBudget)) : t("No daily limit.")} />
      </div>
      <Field orientation="horizontal" className="items-start">
        <Switch
          id={fieldId(FORM, "weeklyDigest")}
          checked={form.weeklyDigest}
          onCheckedChange={(v) => editor.set({ weeklyDigest: v })}
          aria-describedby={`${fieldId(FORM, "weeklyDigest")}-hint`}
          className="mt-0.5"
        />
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={fieldId(FORM, "weeklyDigest")}>{t("Weekly insights digest")}</FieldLabel>
          <FieldDescription id={`${fieldId(FORM, "weeklyDigest")}-hint`}>
            {t("Every week, the main questions by topic with suggested articles, as in Insights, sent to your webhooks. In a webhook, choose the event “{0}”.", t("The weekly insights digest is ready"))}
          </FieldDescription>
        </div>
      </Field>
      <FormEnd s={s} />
    </form>
  );
}

function BudgetField({ form, set, refused, placeholder }: { form: DataForm; set: (p: Partial<DataForm>) => void; refused: Refused; placeholder: string }) {
  const { t, lang } = useI18n();
  const id = fieldId(FORM, "dailyTokenBudget");
  const error = refused.get("dailyTokenBudget");
  // The count starts again at 00:00 UTC: said on the reader's clock, which depends on the day (summer time).
  const next = new Date();
  const midnight = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate() + 1)).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" });
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{t("Daily token budget per widget")}</FieldLabel>
      <Input
        id={id}
        name="dailyTokenBudget"
        type="number"
        inputMode="numeric"
        min={1}
        max={MAX_TOKEN_BUDGET}
        step={1}
        placeholder={placeholder}
        value={form.dailyTokenBudget}
        onChange={(e) => set({ dailyTokenBudget: e.target.value })}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
        aria-invalid={error ? true : undefined}
      />
      <FieldDescription id={`${id}-hint`}>
        {t("For each widget without its own limit. Once a widget reaches it, it answers only with quotes from your knowledge; the count starts again every day at {0}.", midnight)}
      </FieldDescription>
      {error ? <FieldError id={`${id}-error`} role={undefined}>{error}</FieldError> : null}
    </Field>
  );
}
