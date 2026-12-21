/**
 * The organisation's look (PATCH /settings, `brand`): its name and subtitle, logo, accent colour and support contact,
 * with a picture of the console painted as it would be, beside the form. Empty fields are the defaults: the
 * installation's mark (its sign-in page's logo and name), else the product's. «Restore the default look» clears all.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BRAND_LOGO_MAX_BYTES, type SignInPage, type TenantSettings } from "@m-ai-a/protocol";
import { brandVars, THEMES, themeOf } from "@m-ai-a/tokens";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { FieldDescription, FieldError, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { currentThemeName, isDark, setBrandAccent } from "@m-ai-a/ui/lib/theme";
import { Info, Settings, TriangleAlert } from "lucide-react";
import { brandName } from "../../brand";
import { formats } from "../../format";
import { useThemeChoice } from "../../prefs";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { SupportLine } from "../../shell/SupportLine";
import { BrandMark } from "../../signin/AuthLayout";
import { fieldId, TextField } from "../../shell/formFields";
import { accentOnLight, DEFAULT_LOOK, lookBody, lookFormOf, parseHex, type LookForm } from "./model";
import { FormEnd, onSubmit, readFrom, useFormSave } from "./parts";
import { useEditor } from "./useEditor";

const FORM = "look";
const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];
const brandForm = (s: TenantSettings) => lookFormOf(s.brand);

export function ConsoleLook({
  settings,
  page,
  onDirty,
}: {
  settings: TenantSettings;
  /** The installation's sign-in page: its logo and name are the defaults. */
  page: Partial<SignInPage> | undefined;
  onDirty: (dirty: boolean) => void;
}) {
  const { t, lang } = useI18n();
  const [choice] = useThemeChoice();
  const editor = useEditor(settings, brandForm);
  const container = React.useRef<HTMLFormElement>(null);
  const [colorError, setColorError] = React.useState(false);
  const paint = (saved: TenantSettings) => setBrandAccent(saved.brand.accentColor, choice);
  const s = useFormSave<LookForm, TenantSettings>({
    editor,
    form: FORM,
    path: "/v1/admin/settings",
    body: lookBody,
    cache: ["settings"],
    read: readFrom<TenantSettings>("/v1/admin/settings"),
    container,
    // The console takes the new colour at once.
    done: paint,
  });
  React.useEffect(() => onDirty(editor.dirty), [editor.dirty]);
  const form = editor.form;
  const set = editor.set;
  const theme = currentThemeName();
  const themeAccent = THEMES[themeOf(theme)].accent;
  const hex = parseHex(form.accentColor);
  const shade = hex ? accentOnLight(hex, theme) : null;
  const mark = brandName({ page });
  const f = formats(lang);

  return (
    <form
      ref={container}
      id="settings-look"
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (hex === undefined) {
          setColorError(true);
          document.getElementById(fieldId(FORM, "brand.accentColor"))?.focus();
          return;
        }
        onSubmit(s.save)(e);
      }}
    >
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,--spacing(88))]">
        <div className="@container/look flex min-w-0 flex-col gap-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <TextField form={FORM} path="brand.name" label={t("Name (optional)")} maxLength={60} placeholder={mark} value={form.name} onChange={(name) => set({ name })} hint={t("Empty: {0}.", mark)} refused={s.refused} />
            <TextField
              form={FORM}
              path="brand.subtitle"
              label={t("Subtitle (optional)")}
              maxLength={60}
              placeholder={t("Admin console")}
              value={form.subtitle}
              onChange={(subtitle) => set({ subtitle })}
              hint={t("Empty: \"{0}\".", t("Admin console"))}
              refused={s.refused}
            />
          </div>
          {/* Side by side only where the logo's button and its hint fit beside the logo. */}
          <div className="grid gap-6 @xl/look:grid-cols-2">
            <LogoField form={form} set={set} page={page} error={s.refused.get("brand.logo")} maxKb={f.num(BRAND_LOGO_MAX_BYTES / 1024)} />
            <FieldSet>
              <FieldLegend variant="label">{t("Accent color")}</FieldLegend>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="color"
                  aria-label={t("Pick a color")}
                  className="h-9 w-12 cursor-pointer rounded-lg border bg-field p-1"
                  value={hex ?? themeAccent}
                  onChange={(e) => {
                    setColorError(false);
                    set({ accentColor: e.target.value });
                  }}
                />
                <Input
                  id={fieldId(FORM, "brand.accentColor")}
                  name="brand.accentColor"
                  aria-label={t("Color code")}
                  className="w-32"
                  maxLength={7}
                  spellCheck={false}
                  autoCapitalize="off"
                  placeholder={themeAccent}
                  value={form.accentColor}
                  onChange={(e) => {
                    setColorError(false);
                    set({ accentColor: e.target.value });
                  }}
                  aria-invalid={colorError || s.refused.has("brand.accentColor") ? true : undefined}
                  aria-describedby={`${fieldId(FORM, "brand.accentColor")}-hint${colorError ? ` ${fieldId(FORM, "brand.accentColor")}-error` : ""}`}
                />
                <Button type="button" variant="outline" disabled={!form.accentColor} onClick={() => set({ accentColor: "" })}>
                  {t("Default")}
                </Button>
              </div>
              <FieldDescription id={`${fieldId(FORM, "brand.accentColor")}-hint`}>{t("Buttons, links and highlights. Empty: the theme's own.")}</FieldDescription>
              {colorError || s.refused.get("brand.accentColor") ? (
                <FieldError id={`${fieldId(FORM, "brand.accentColor")}-error`} role={undefined}>
                  {colorError ? t("Enter the color as # followed by six digits or letters a to f, or leave it empty for the default.") : s.refused.get("brand.accentColor")}
                </FieldError>
              ) : null}
              {shade?.adjusted ? (
                <Alert variant="info">
                  <Info aria-hidden="true" />
                  <AlertDescription>{t("On light pages the console uses a darker shade of this color, so that links and text on it stay easy to read.")}</AlertDescription>
                </Alert>
              ) : null}
              {shade && shade.textContrast < 4.5 ? (
                <Alert variant="warning">
                  <TriangleAlert aria-hidden="true" />
                  <AlertDescription>{t("Text on this color is hard to read (contrast {0}:1; at least 4.5:1 is advised). A darker or lighter shade works better.", shade.textContrast.toLocaleString(lang, { maximumFractionDigits: 1 }))}</AlertDescription>
                </Alert>
              ) : null}
            </FieldSet>
          </div>
          <TextField
            form={FORM}
            path="brand.supportContact"
            label={t("Support contact (optional)")}
            maxLength={120}
            placeholder={t("e.g. IT help desk, ext. 1234")}
            value={form.supportContact}
            onChange={(supportContact) => set({ supportContact })}
            hint={t("Shown as \"Need help?\" under the menu. An e-mail or https:// address becomes a link.")}
            refused={s.refused}
          />
        </div>
        <LookPreview form={form} page={page} dark={isDark(choice)} theme={theme} />
      </div>
      <FormEnd s={s} />
      <RestoreDefault
        settings={settings}
        revision={editor.revision}
        onRestored={(saved) => {
          editor.saved(editor.form, saved);
          paint(saved);
        }}
      />
    </form>
  );
}

/** The logo: a picture of it, Choose and Remove; PNG, JPEG or WebP up to the server's size, read in the browser. */
function LogoField({ form, set, page, error, maxKb }: { form: LookForm; set: (p: Partial<LookForm>) => void; page: Partial<SignInPage> | undefined; error?: string; maxKb: string }) {
  const { t, lang } = useI18n();
  const file = React.useRef<HTMLInputElement>(null);
  const choose = React.useRef<HTMLButtonElement>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const shown = form.logo ? [form.logo] : page?.logo ? [page.logo] : [];
  return (
    <FieldSet data-invalid={error || problem ? true : undefined}>
      <FieldLegend variant="label">{t("Logo or icon")}</FieldLegend>
      <div className="flex items-start gap-3">
        <span aria-hidden={shown.length ? undefined : true} className="flex size-14 shrink-0 items-center justify-center rounded-lg border bg-background p-1">
          {shown.length ? <BrandMark sources={shown} className="size-12" alt={form.logo ? t("Current logo") : t("The sign-in page's logo")} /> : null}
        </span>
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <Button ref={choose} type="button" variant="outline" onClick={() => file.current?.click()}>
              {t("Choose an image…")}
            </Button>
            {form.logo ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  set({ logo: null });
                  choose.current?.focus();
                }}
              >
                {t("Remove logo")}
              </Button>
            ) : null}
          </div>
          <input
            ref={file}
            type="file"
            hidden
            accept={LOGO_TYPES.join(",")}
            aria-label={t("Logo or icon")}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              if (!LOGO_TYPES.includes(f.type)) return setProblem(t("Choose a PNG, JPEG or WebP image. SVG files are not accepted."));
              if (f.size > BRAND_LOGO_MAX_BYTES)
                return setProblem(t("The image is {0} KB; the limit is {1} KB. Save it smaller and try again.", Math.ceil(f.size / 1024).toLocaleString(lang), maxKb));
              const reader = new FileReader();
              reader.onload = () => {
                setProblem(null);
                set({ logo: String(reader.result) });
              };
              reader.onerror = () => setProblem(t("The image could not be read."));
              reader.readAsDataURL(f);
            }}
          />
          <FieldDescription>
            {t("Square PNG, JPEG or WebP, up to {0} KB.", maxKb)} {page?.logo ? t("Without one: the logo of the sign-in page.") : t("Without one: the name is shown alone.")}
          </FieldDescription>
          {problem || error ? <FieldError role={undefined}>{problem ?? error}</FieldError> : null}
        </div>
      </div>
    </FieldSet>
  );
}

/** A picture of the console with these values, in the colours it would have now: nothing in it can be used. */
function LookPreview({ form, page, dark, theme }: { form: LookForm; page: Partial<SignInPage> | undefined; dark: boolean; theme: string }) {
  const { t } = useI18n();
  const hex = parseHex(form.accentColor);
  const vars = brandVars(hex ?? null, dark ? "dark" : "light", themeOf(theme)) as React.CSSProperties;
  const logos = [form.logo, page?.logo].filter((s): s is string => Boolean(s));
  return (
    <figure className="flex flex-col gap-2 xl:sticky xl:top-4 xl:self-start">
      <figcaption className="text-sm font-medium text-muted-foreground">{t("Preview")}</figcaption>
      <div aria-hidden="true" inert className={`${dark ? "dark" : "light"} overflow-hidden rounded-xl border bg-background text-foreground`} style={vars}>
        <div className="flex">
          <div className="flex w-40 shrink-0 flex-col gap-3 border-e bg-sidebar p-3 text-sidebar-foreground">
            <div className="flex items-center gap-2">
              {logos.length ? <BrandMark sources={logos} className="size-8" /> : <span className="size-8 shrink-0 rounded-md bg-primary bg-(image:--button-fill)" />}
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-heading">{form.name.trim() || brandName({ page })}</p>
                <p className="truncate text-2xs text-muted-foreground">{form.subtitle.trim() || t("Admin console")}</p>
              </div>
            </div>
            <span className="flex items-center gap-2 rounded-md bg-(image:--tint-fill) px-2 py-1.5 text-sm font-semibold text-sidebar-primary">
              <Settings className="size-4" />
              {t("Settings")}
            </span>
            <SupportLine contact={form.supportContact.trim() || null} className="mt-auto text-2xs" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
            <span className="h-2 w-3/4 rounded-full bg-muted" />
            <span className="h-2 w-1/2 rounded-full bg-muted" />
            <span className="text-sm font-medium break-words text-primary underline underline-offset-4">{t("A link")}</span>
            <span className="inline-flex w-fit items-center rounded-lg bg-primary bg-(image:--button-fill) px-3 py-1.5 text-sm font-semibold text-button-foreground">{t("Save")}</span>
          </div>
        </div>
      </div>
      {form.supportContact.trim() ? null : <p className="text-sm text-muted-foreground">{t("No support contact.")}</p>}
    </figure>
  );
}

/** Removes everything the organisation set for its look, after asking. */
function RestoreDefault({ settings, revision, onRestored }: { settings: TenantSettings; revision: number | undefined; onRestored: (saved: TenantSettings) => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const key = useQueryKey();
  const [asking, setAsking] = React.useState(false);
  const restore = useMutation({
    mutationFn: () =>
      api<TenantSettings>("/v1/admin/settings", {
        method: "PATCH",
        body: { brand: { name: null, subtitle: null, logo: null, accentColor: null, supportContact: null }, ...(revision !== undefined ? { revision } : {}) },
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(key("settings"), saved);
      onRestored(saved);
      setAsking(false);
    },
  });
  const isDefault = JSON.stringify(lookFormOf(settings.brand)) === JSON.stringify(DEFAULT_LOOK);
  if (isDefault) return null;
  return (
    <div className="flex flex-col items-start gap-2">
      <Button type="button" variant="ghost" onClick={() => setAsking(true)}>
        {t("Restore the default look")}
      </Button>
      {asking ? (
        <Dialog open onOpenChange={(o) => o || restore.isPending || setAsking(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("Restore the default look?")}</DialogTitle>
              <DialogDescription>{t("The name, logo, color and support contact set here are removed. The console goes back to its default look.")}</DialogDescription>
            </DialogHeader>
            {restore.isError ? <ErrorNotice error={restore.error} /> : null}
            <DialogFooter>
              <Button variant="outline" onClick={() => setAsking(false)} autoFocus>
                {t("Cancel")}
              </Button>
              <Button disabled={restore.isPending} onClick={() => restore.mutate()}>
                {restore.isPending ? <Spinner aria-hidden="true" /> : null}
                {t("Restore")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
