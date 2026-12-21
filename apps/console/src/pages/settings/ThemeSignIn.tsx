/**
 * The installation's look, one for the whole server: the theme of both consoles (PATCH /settings/console-theme) and
 * the sign-in page's texts and pictures (PATCH /settings/sign-in-page). The texts are in one language (the
 * installation's until one is chosen) with versions in the consoles' other languages: a person reads those of their
 * console's language, else the console's own, never two languages on one page. Read-only when the server's operator
 * sets them (the platform API, or more than one organisation).
 */
import * as React from "react";
import type { ConsoleThemeView, SignInPageView } from "@m-ai-a/protocol";
import { THEMES, themeOf } from "@m-ai-a/tokens";
import { Button } from "@m-ai-a/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { FieldDescription, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Badge } from "@m-ai-a/ui/components/badge";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@m-ai-a/ui/components/tabs";
import { LANGUAGES, msg, useI18n } from "@m-ai-a/ui/i18n";
import { setThemeName } from "@m-ai-a/ui/lib/theme";
import { Plus } from "lucide-react";
import { useInstallation } from "../../languages/installation";
import { SelectField, TextField } from "../../shell/formFields";
import { missingInVersion, newVersion, PAGE_TEXT_MAX, PAGE_TEXTS, signInBody, signInFormOf, themeBody, themeFormOf, type PageText, type SignInForm, type ThemeForm } from "./model";
import { FormEnd, OperatorSets, onSubmit, readFrom, SavedBy, useFormSave } from "./parts";
import { useEditor } from "./useEditor";

/**
 * The languages of the consoles, whose people may read the sign-in page: this console's and the classic one's (which
 * also speaks Chinese). A language already used by the texts is offered too.
 */
const CONSOLE_LANGUAGES = [...new Set([...Object.keys(LANGUAGES), "zh"])];

/** What each theme the product ships looks like; a theme this console does not know is shown by its name. */
const THEME_LABELS: Record<string, string> = {
  "m-ai-a": msg("M-AI-A: teal, gradient buttons, round corners"),
  institutional: msg("Institutional: blue, the device's own fonts, flat buttons, small corners"),
};

const PAGE_TEXT_LABELS: Record<PageText, string> = {
  title: msg("Title"),
  text: msg("Sentence under the title"),
  serviceText: msg("Service line"),
};

/** A language by its own name ("Italiano"), else its code. */
function ownName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code);
    if (name && name !== code) return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {}
  return code;
}

export function ThemeSignIn({
  theme,
  page,
  themeKey,
  pageKey,
  onDirty,
}: {
  theme: ConsoleThemeView;
  page: SignInPageView;
  themeKey: readonly unknown[];
  pageKey: readonly unknown[];
  onDirty: (dirty: boolean) => void;
}) {
  const [themeDirty, setThemeDirty] = React.useState(false);
  const [pageDirty, setPageDirty] = React.useState(false);
  React.useEffect(() => onDirty(themeDirty || pageDirty), [themeDirty, pageDirty]);
  return (
    <div className="flex flex-col gap-10">
      {!theme.editable || !page.editable ? <OperatorSets /> : null}
      <ThemeForm view={theme} queryKey={themeKey} onDirty={setThemeDirty} />
      <SignInPageForm view={page} queryKey={pageKey} onDirty={setPageDirty} />
    </div>
  );
}

function ThemeForm({ view, queryKey, onDirty }: { view: ConsoleThemeView; queryKey: readonly unknown[]; onDirty: (d: boolean) => void }) {
  const { t } = useI18n();
  const editor = useEditor(view, themeFormOf);
  const container = React.useRef<HTMLFormElement>(null);
  const s = useFormSave<ThemeForm, ConsoleThemeView>({
    editor,
    form: "theme",
    path: "/v1/admin/settings/console-theme",
    body: (_opened, typed, revision) => themeBody(typed, revision),
    queryKey,
    read: readFrom<ConsoleThemeView>("/v1/admin/settings/console-theme"),
    container,
    // Both consoles take it from the next page they open; this one at once.
    done: (saved) => setThemeName(saved.name),
  });
  React.useEffect(() => onDirty(editor.dirty), [editor.dirty]);
  const ro = !view.editable;
  return (
    <form ref={container} id="settings-theme" className="flex flex-col gap-4" onSubmit={onSubmit(s.save)} aria-labelledby="settings-theme-title">
      <h3 id="settings-theme-title" className="font-heading text-base font-semibold text-heading">
        {t("Theme")}
      </h3>
      <FieldSet>
        <FieldLegend className="sr-only">{t("Theme")}</FieldLegend>
        <RadioGroup
          value={editor.form.name}
          onValueChange={(name) => editor.set({ name })}
          disabled={ro}
          aria-describedby="settings-theme-hint"
        >
          {view.themes.map((name) => {
            const known = THEMES[themeOf(name)];
            return (
              <label
                key={name}
                htmlFor={`settings-theme-${name}`}
                className="flex cursor-pointer items-start gap-3 rounded-lg border p-4 text-sm has-data-[state=checked]:border-primary"
              >
                <RadioGroupItem id={`settings-theme-${name}`} value={name} className="mt-0.5" />
                <span className="flex min-w-0 flex-col gap-2">
                  <span>{THEME_LABELS[name] ? t(THEME_LABELS[name]) : name}</span>
                  {themeOf(name) === name ? (
                    <span aria-hidden="true" className="flex gap-1">
                      {/* The theme's accent and surfaces, as a swatch. */}
                      <span className="h-4 w-8 rounded-sm border bg-(--swatch)" style={{ "--swatch": known.accent } as React.CSSProperties} />
                      <span className="h-4 w-8 rounded-sm border bg-(--swatch)" style={{ "--swatch": known.light.background } as React.CSSProperties} />
                      <span className="h-4 w-8 rounded-sm border bg-(--swatch)" style={{ "--swatch": known.dark.background } as React.CSSProperties} />
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </RadioGroup>
        <FieldDescription id="settings-theme-hint">{t("For both consoles and the sign-in page, for every organization on this server.")}</FieldDescription>
      </FieldSet>
      <FormEnd s={s} readOnly={ro} savedBy={<SavedBy at={view.updatedAt} by={view.updatedBy} />} />
    </form>
  );
}

function SignInPageForm({ view, queryKey, onDirty }: { view: SignInPageView; queryKey: readonly unknown[]; onDirty: (d: boolean) => void }) {
  const { t, plural } = useI18n();
  const installation = useInstallation();
  const editor = useEditor(view, (v: SignInPageView) => signInFormOf(v.page));
  const container = React.useRef<HTMLFormElement>(null);
  const s = useFormSave<SignInForm, SignInPageView>({
    editor,
    form: "page",
    path: "/v1/admin/settings/sign-in-page",
    body: signInBody,
    queryKey,
    read: readFrom<SignInPageView>("/v1/admin/settings/sign-in-page"),
    container,
  });
  React.useEffect(() => onDirty(editor.dirty), [editor.dirty]);
  const form = editor.form;
  const set = editor.set;
  const ro = !view.editable;
  // Texts saved before a language could be chosen are in the installation's.
  const installed = installation.data?.language ?? "en";
  const main = form.language || installed;
  const versions = Object.keys(form.texts);
  const [tab, setTab] = React.useState("main");
  const shown = tab === "main" || versions.includes(tab) ? tab : "main";
  const left = CONSOLE_LANGUAGES.filter((c) => c !== main && !versions.includes(c));
  const mainChoices = [...new Set([...CONSOLE_LANGUAGES, main])].map((c) => [c, ownName(c), versions.includes(c)] as const);
  const text = (path: keyof SignInForm & string, label: string, max: number, extra: Partial<React.ComponentProps<typeof TextField>> = {}) => (
    <TextField form="page" path={path} label={label} maxLength={max} readOnly={ro} value={form[path] as string} onChange={(v) => set({ [path]: v } as Partial<SignInForm>)} refused={s.refused} {...extra} />
  );
  const image = (path: keyof SignInForm & string, label: string, hint?: string) =>
    text(path, label, 500, { placeholder: "/…", spellCheck: false, autoCapitalize: "off", className: "[&_input]:font-mono", hint: hint ?? t("An address on this server, for example /images/logo.png.") });
  const setVersion = (code: string, key: PageText, value: string) => set({ texts: { ...form.texts, [code]: { ...(form.texts[code] ?? newVersion()), [key]: value } } });

  return (
    <form
      ref={container}
      id="settings-page"
      className="flex flex-col gap-6"
      onSubmit={onSubmit(s.save)}
      aria-labelledby="settings-page-title"
      // A value the browser refuses on a hidden language: that language is shown, so the browser can point at it.
      onInvalidCapture={(e) => {
        const panel = (e.target as HTMLElement).closest<HTMLElement>("[data-language-tab]");
        if (panel && panel.dataset.languageTab !== shown) setTab(panel.dataset.languageTab!);
      }}
    >
      <div className="flex flex-col gap-1">
        <h3 id="settings-page-title" className="font-heading text-base font-semibold text-heading">
          {t("Sign-in page")}
        </h3>
        <p className="text-sm text-muted-foreground">{t("Texts and pictures beside the sign-in form. Empty: the product's own.")}</p>
      </div>
      <fieldset className="flex min-w-0 flex-col gap-4 rounded-xl border p-4">
        <legend className="px-1 font-semibold text-heading">{t("Texts beside the form")}</legend>
        <Tabs value={shown} onValueChange={setTab}>
          <div className="flex flex-wrap items-center gap-2">
            <TabsList aria-label={t("Languages of these texts")}>
              <TabsTrigger value="main" lang={main}>
                {ownName(main)}
              </TabsTrigger>
              {versions.map((code) => {
                const n = missingInVersion(form, code);
                return (
                  <TabsTrigger key={code} value={code}>
                    <span lang={code}>{ownName(code)}</span>
                    {n ? (
                      <>
                        <Badge variant="warning" aria-hidden="true">
                          {n}
                        </Badge>
                        <span className="sr-only">, {plural(n, "{0} main text not yet in this language", "{0} main texts not yet in this language")}</span>
                      </>
                    ) : null}
                  </TabsTrigger>
                );
              })}
            </TabsList>
            {ro || !left.length ? null : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="sm">
                    <Plus aria-hidden="true" />
                    {t("Add a language")}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuLabel>{t("Add the texts in:")}</DropdownMenuLabel>
                  {left.map((code) => (
                    <DropdownMenuItem
                      key={code}
                      onSelect={() => {
                        set({ texts: { ...form.texts, [code]: newVersion() } });
                        setTab(code);
                      }}
                    >
                      <span lang={code}>{ownName(code)}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          <p className="text-sm text-muted-foreground">{t("People whose console is in a language with texts here read those; everyone else reads the product's own texts.")}</p>
          <TabsContent value="main" forceMount hidden={shown !== "main"} data-language-tab="main">
            <SelectField
              form="page"
              path="language"
              label={t("Language of these texts")}
              value={main}
              disabled={ro}
              onChange={(v) => set({ language: !editor.opened.language && v === installed ? "" : v })}
              options={mainChoices}
              hint={t("The language you write the texts below in.")}
              refused={s.refused}
            />
            <div className="grid gap-4 lg:grid-cols-2">
              {text("title", t("Title"), PAGE_TEXT_MAX.title, { placeholder: t("Manage your digital assistant") })}
              {text("text", t("Sentence under the title"), PAGE_TEXT_MAX.text, { placeholder: t("Sign in to set up the assistant and follow its work.") })}
              {text("serviceText", t("Service line"), PAGE_TEXT_MAX.serviceText, { hint: t("Under the texts, e.g. whose service this is.") })}
              {image("serviceLogo", t("Logo of the service line"))}
            </div>
          </TabsContent>
          {versions.map((code) => (
            <TabsContent key={code} value={code} forceMount hidden={shown !== code} data-language-tab={code} lang={code}>
              <div className="grid gap-4 lg:grid-cols-2">
                {PAGE_TEXTS.map((key) => (
                  <TextField
                    key={key}
                    form="page"
                    path={`texts.${code}.${key}`}
                    label={t(PAGE_TEXT_LABELS[key])}
                    maxLength={PAGE_TEXT_MAX[key]}
                    readOnly={ro}
                    value={form.texts[code]?.[key] ?? ""}
                    onChange={(v) => setVersion(code, key, v)}
                    hint={form[key].trim() ? t("Main text: {0}", form[key].trim()) : key === "serviceText" ? undefined : t("Main text: the console's own.")}
                    refused={s.refused}
                  />
                ))}
              </div>
              {ro ? null : (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const { [code]: _gone, ...rest } = form.texts;
                      set({ texts: rest });
                      setTab("main");
                    }}
                  >
                    {t("Remove this language")}
                  </Button>
                </div>
              )}
            </TabsContent>
          ))}
        </Tabs>
      </fieldset>
      <div className="grid gap-4 lg:grid-cols-2">
        {image("logo", t("Logo above the texts"))}
        {text("logoName", t("Name beside the logo"), 60, {
          hint: t("Also read out in place of the logo. Where an organization set no name or logo of its own, the console's menu and browser tab show this logo and name."),
        })}
        {image("mascot", t("Picture beside the form"), t("Shown on computers and tablets, small on phones, with a greeting."))}
        {image("background", t("Page background"), t("Light theme only."))}
        {text("poweredByName", t("\"Powered by\" name"), 60)}
        {image("poweredByLogo", t("\"Powered by\" logo"))}
      </div>
      <FormEnd s={s} readOnly={ro} savedBy={<SavedBy at={view.updatedAt} by={view.updatedBy} />} />
    </form>
  );
}
