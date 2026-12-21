/**
 * Who supplies and runs this installation (PATCH /settings/vendor, the fields changed), for the documents a
 * data-protection officer or a tender asks for. One set for the whole server; read-only when its operator sets them.
 */
import * as React from "react";
import type { VendorSettingsView } from "@m-ai-a/protocol";
import { useI18n } from "@m-ai-a/ui/i18n";
import { SelectField, TextField } from "../../shell/formFields";
import { vendorBody, vendorFormOf, type VendorForm } from "./model";
import { FormEnd, OperatorSets, onSubmit, readFrom, SavedBy, useFormSave } from "./parts";
import { useEditor } from "./useEditor";

const FORM = "vendor";
const formOf = (v: VendorSettingsView) => vendorFormOf(v.vendor);

export function Vendor({ view, queryKey, onDirty }: { view: VendorSettingsView; queryKey: readonly unknown[]; onDirty: (dirty: boolean) => void }) {
  const { t, lang } = useI18n();
  const editor = useEditor(view, formOf);
  const container = React.useRef<HTMLFormElement>(null);
  const s = useFormSave<VendorForm, VendorSettingsView>({
    editor,
    form: FORM,
    path: "/v1/admin/settings/vendor",
    body: vendorBody,
    queryKey,
    read: readFrom<VendorSettingsView>("/v1/admin/settings/vendor"),
    container,
  });
  React.useEffect(() => onDirty(editor.dirty), [editor.dirty]);
  const ro = !view.editable;
  const form = editor.form;
  const field = (path: keyof VendorForm, label: string, max: number, extra: Partial<React.ComponentProps<typeof TextField>> = {}) => (
    <TextField form={FORM} path={path} label={label} maxLength={max} readOnly={ro} value={form[path]} onChange={(v) => editor.set({ [path]: v } as Partial<VendorForm>)} refused={s.refused} {...extra} />
  );
  // The server's list, each marked when in the EU, by its name in the console's language.
  const countries = React.useMemo(() => {
    let names: Intl.DisplayNames | null = null;
    try {
      names = new Intl.DisplayNames([lang], { type: "region" });
    } catch {}
    return view.countries
      .map((c) => ({ ...c, name: names?.of(c.code) ?? c.code }))
      .sort((a, b) => a.name.localeCompare(b.name, lang))
      .map((c) => [c.code, c.eu ? `${c.name} · ${t("EU")}` : c.name] as const);
  }, [view.countries, lang]);
  const eu = view.countries.find((c) => c.code === form.hostingCountry)?.eu;

  return (
    <form ref={container} id="settings-vendor" className="flex flex-col gap-6" onSubmit={onSubmit(s.save)}>
      {ro ? <OperatorSets /> : null}
      <div className="grid gap-6 lg:grid-cols-2">
        {field("legalName", t("Legal name"), 200, { placeholder: t("e.g. Example S.r.l.") })}
        {field("address", t("Registered address"), 500, { placeholder: t("Street, postcode, town, country") })}
        {field("privacyContact", t("Data protection officer or privacy contact"), 300, { placeholder: t("e.g. dpo@example.com"), hint: t("A name, an e-mail address or a page.") })}
        {field("securityContact", t("Security contact"), 300, { placeholder: "security@example.com", hint: t("An e-mail address or an https:// page where people report a vulnerability.") })}
        {field("supportPeriodMonths", t("Support period (months)"), 3, {
          type: "number",
          inputMode: "numeric",
          min: 1,
          max: 600,
          step: 1,
          hint: t("Security updates for each version."),
        })}
        {field("hostingProvider", t("Hosting provider"), 200, {
          placeholder: t("e.g. the cloud provider or data centre"),
          hint: t("Who hosts the server: a cloud provider, a data centre or the organization itself."),
        })}
        <SelectField
          form={FORM}
          path="hostingCountry"
          label={t("Hosting country")}
          value={form.hostingCountry}
          disabled={ro}
          onChange={(hostingCountry) => editor.set({ hostingCountry })}
          options={[["", t("Not set")] as const, ...countries]}
          hint={
            !form.hostingCountry
              ? t("Not set: models on your own network count as region not known.")
              : eu
                ? t("In the European Union: models on your own network count as processing data in the EU.")
                : t("Outside the European Union: models on your own network count as processing data outside the EU.")
          }
          refused={s.refused}
        />
      </div>
      <FormEnd s={s} readOnly={ro} savedBy={<SavedBy at={view.updatedAt} by={view.updatedBy} />} />
    </form>
  );
}
