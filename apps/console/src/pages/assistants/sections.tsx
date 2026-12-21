/**
 * The categories of the assistant editor (views/assistants.js assistantForm, #158), each a panel of the form: General,
 * Texts for visitors, Knowledge, Official websites and laws (1.0.50 and 1.0.54, new here), Answers (with the form of
 * address, 1.0.47, new here), Human handoff, Guardrails, Advanced settings. The editor keeps the form; these draw it.
 */
import * as React from "react";
import type { Action, AdminDefaults, Assistant, AssistantTemplate, KnowledgeSource, McpServer, Playbook, Widget } from "@m-ai-a/protocol";
import { PUBLIC_ADMINISTRATION_DOMAINS } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Info, ListPlus } from "lucide-react";
import { languageName } from "../../languages/installation";
import { LanguageTabs } from "../../languages/LanguageTabs";
import { PageLink } from "../../links";
import { isOne } from "../../words";
import { AreaField, fieldId, SelectField, TextField, type Refused } from "../../shell/formFields";
import { badDomains, EMPTY_VERSION, lines, listProblem, LIST_RULES, missingTexts, ownText, withPublicAdministration, type AssistantForm, type FormContext, type VersionForm } from "./assistantForm";
import { ADDRESSES, LENGTHS, QUOTES_FLOORS, TONES, typeName, type SectionKey } from "./assistantWords";
import { CheckField, FORM, ItemChecks, SwitchField } from "./controls";
import { SuggestionsSeen } from "./SuggestionsSeen";

/** What the form offers, read when it opens: another administrator may have added items since the page loaded. */
export interface EditorData {
  sources: KnowledgeSource[];
  models: { alias: string }[];
  actions: Action[];
  mcpServers: McpServer[];
  playbooks: Playbook[];
  widgets: Widget[];
  installation: AdminDefaults | null | undefined;
}

export interface SectionProps {
  form: AssistantForm;
  set: (patch: Partial<AssistantForm>) => void;
  setForm: React.Dispatch<React.SetStateAction<AssistantForm>>;
  data: EditorData;
  refused: Refused;
  readOnly: boolean;
  /** The saved assistant; null for a new one. */
  assistant: Assistant | null;
  ctx: FormContext;
  /** The language tabs of the texts (shown tab), kept by the editor so a refused field can show its tab. */
  languageTab: { tab: string; onTab: (tab: string) => void };
  /** New assistants: the template picker (General). */
  templates?: React.ReactNode;
}

/** A group of settings in a category, with its name and a line about it. */
export function Group({ legend, intro, children }: { legend: string; intro?: React.ReactNode; children: React.ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-4 rounded-xl border p-4">
      <legend className="px-1 font-semibold text-heading">{legend}</legend>
      {intro ? <p className="-mt-2 text-sm text-muted-foreground">{intro}</p> : null}
      {children}
    </fieldset>
  );
}

/**
 * A list typed one per line in the field at `path`, with the API's limits checked as it is typed: the browser stops
 * the save on it and says what to change (views/assistants.js listRule).
 */
function useListRule(path: string, value: string, rule?: string, problem?: (text: string) => string) {
  const { t, lang } = useI18n();
  const id = fieldId(FORM, path);
  React.useEffect(() => {
    const el = document.getElementById(id) as HTMLTextAreaElement | null;
    if (!el) return;
    const r = rule ? LIST_RULES[rule] : undefined;
    const p = r ? listProblem(value, r) : null;
    const n = (x: number) => x.toLocaleString(lang);
    const text = !r || !p
      ? (problem?.(value) ?? "")
      : p.kind === "many"
        ? t("Up to {0} lines: remove {1}.", n(r.max), n(p.over))
        : p.kind === "long"
          ? t("Line {0} is too long: at most {1} characters.", n(p.line), n(r.maxLength))
          : t("Line {0} is too short: at least {1} characters.", n(p.line), n(r.minLength ?? 1));
    el.setCustomValidity(text);
  }, [id, value, rule, problem, t, lang]);
}

const labelOf = (t: (k: string) => string, choices: readonly (readonly [string, string])[]) => choices.map(([v, l]) => [v, t(l)] as const);

export function GeneralSection({ form, set, data, refused, readOnly, templates }: SectionProps) {
  const { t } = useI18n();
  const aliases = data.models.map((m) => m.alias);
  // A type removed since it was saved still shows, so the field says what is saved.
  if (form.modelAlias && !aliases.includes(form.modelAlias)) aliases.push(form.modelAlias);
  return (
    <div className="flex flex-col gap-5">
      {templates}
      <TextField
        form={FORM}
        path="name"
        label={t("Name")}
        required
        maxLength={100}
        dir="auto"
        value={form.name}
        onChange={(name) => set({ name })}
        hint={t("The chat's title.")}
        refused={refused}
        disabled={readOnly}
      />
      <AreaField
        form={FORM}
        path="instructions"
        label={t("Instructions")}
        rows={8}
        maxLength={20000}
        placeholder={t("Tone, scope, what to do when unsure…")}
        value={form.instructions}
        onChange={(instructions) => set({ instructions })}
        hint={t("Safety rules and citing the sources always apply.")}
        refused={refused}
        disabled={readOnly}
      />
      <SelectField
        form={FORM}
        path="modelAlias"
        label={t("Model type")}
        className="sm:max-w-sm"
        value={form.modelAlias}
        onChange={(modelAlias) => set({ modelAlias })}
        options={aliases.map((a) => [a, typeName(t, a)] as const)}
        hint={t("With Private, search and small tasks also use only models on your network or approved for confidential data.")}
        refused={refused}
        disabled={readOnly}
      />
    </div>
  );
}

/** The fields of a version: each says the main text it stands for, or that visitors read a built-in one. */
function VersionFields({ code, form, set, refused, readOnly, ctx, installation }: { code: string; installation: AdminDefaults | null | undefined } & Pick<SectionProps, "form" | "set" | "refused" | "readOnly" | "ctx">) {
  const { t } = useI18n();
  const v = form.versions[code] ?? EMPTY_VERSION;
  useListRule(`texts.${code}.suggestions`, v.suggestions, "suggestions");
  const name = languageName(code, installation);
  const setV = (patch: Partial<VersionForm>) => set({ versions: { ...form.versions, [code]: { ...v, ...patch } } });
  const main = (text: string, builtIn?: string) => (text.trim() ? <MainText text={text} lang={form.mainLanguage} /> : (builtIn ?? t("Main text: none.")));
  const builtIn = t("Main text: the built-in one, in the visitor's language.");
  const line = (key: keyof VersionForm, label: string, max: number, hint: React.ReactNode) => (
    <TextField
      form={FORM}
      path={`texts.${code}.${key}`}
      label={label}
      maxLength={max}
      lang={code}
      dir="auto"
      value={v[key]}
      onChange={(x) => setV({ [key]: x })}
      hint={hint}
      refused={refused}
      disabled={readOnly}
      aria-label={t("{0} ({1})", label, name)}
    />
  );
  const ownHandoff = ownText(ctx, "handoff", form.handoffMessage);
  return (
    <div className="flex flex-col gap-5">
      {line("name", t("Name"), 100, main(form.name))}
      {line("greeting", t("Greeting"), 500, main(form.greeting))}
      <AreaField
        form={FORM}
        path={`texts.${code}.suggestions`}
        label={t("Suggested questions")}
        rows={3}
        lang={code}
        dir="auto"
        value={v.suggestions}
        onChange={(suggestions) => setV({ suggestions })}
        hint={t("Empty: no suggested questions in this language.")}
        refused={refused}
        disabled={readOnly}
      />
      <div className="grid gap-5 md:grid-cols-2">
        {line("placeholder", t("Input placeholder"), 120, main(form.placeholder, builtIn))}
        {line("disclaimer", t("Disclaimer"), 300, main(form.disclaimer))}
      </div>
      <Group legend={t("Human handoff")}>
        <TextField
          form={FORM}
          path={`handoff.messages.${code}`}
          label={t("Message shown to the person")}
          maxLength={1000}
          lang={code}
          dir="auto"
          value={v.message}
          onChange={(message) => setV({ message })}
          hint={
            ownHandoff ? (
              <>
                {t("Empty: visitors who write in this language read one line in their language, then the main message as written:")} <MainText text={ownHandoff} lang={form.mainLanguage} />
              </>
            ) : (
              t("Empty: visitors who write in this language read the built-in message, in this language.")
            )
          }
          refused={refused}
          disabled={readOnly}
        />
        <div className="grid gap-5 md:grid-cols-2">
          {line("handoffLabel", t("Button label"), 60, main(form.handoffLabel, builtIn))}
          {line("teamName", t("Team name people see"), 80, main(form.handoffAgentName, builtIn))}
        </div>
      </Group>
      {line("refusalMessage", t("Refusal message"), 1000, main(ownText(ctx, "refusal", form.refusalMessage), builtIn))}
    </div>
  );
}

/** "Main text: …" under a version's field, in the main texts' language, cut after 120 characters. */
function MainText({ text, lang }: { text: string; lang: string }) {
  const { t } = useI18n();
  const shown = text.length > 120 ? `${text.slice(0, 120)}…` : text;
  return (
    <>
      {t("Main text:")}{" "}
      <span dir="auto" lang={lang || undefined}>
        {shown.replace(/\n/g, " · ")}
      </span>
    </>
  );
}

export function TextsSection(props: SectionProps) {
  const { form, set, setForm, data, refused, readOnly, assistant, ctx, languageTab } = props;
  const { t } = useI18n();
  useListRule("suggestions", form.suggestions, "suggestions");
  const installation = data.installation;
  const languages = installation?.languages ?? [];
  const mainChoices: (readonly [string, string])[] = [["", t("Not set: each widget's language")], ...languages.map((l) => [l.code, l.name] as const)];
  if (form.mainLanguage && !languages.some((l) => l.code === form.mainLanguage)) mainChoices.push([form.mainLanguage, languageName(form.mainLanguage, installation)]);
  const feeds = data.sources.filter((s) => s.type === "suggestions");
  const feedChoices: (readonly [string, string])[] = [["", t("None")], ...feeds.map((s) => [s.id, s.name] as const)];
  if (form.feedSourceId && !feeds.some((s) => s.id === form.feedSourceId)) feedChoices.push([form.feedSourceId, form.feedSourceId]);
  return (
    <div className="flex flex-col gap-5">
      <LanguageTabs
        legend={t("Texts for visitors")}
        installation={installation}
        mainLanguage={form.mainLanguage || null}
        codes={form.codes}
        tab={languageTab.tab}
        onTab={languageTab.onTab}
        readOnly={readOnly}
        // Versions need the main texts' language first: each widget then knows which texts are in its own.
        addBlocked={form.mainLanguage ? null : t("First choose the language of the main texts, then add a language.")}
        missing={(code) => missingTexts(form, code, ctx)}
        onAdd={(code) => setForm((f) => ({ ...f, codes: [...f.codes, code], versions: { ...f.versions, [code]: f.versions[code] ?? EMPTY_VERSION } }))}
        onRemove={(code) =>
          setForm((f) => {
            const versions = { ...f.versions };
            delete versions[code];
            return { ...f, codes: f.codes.filter((c) => c !== code), versions };
          })
        }
        main={
          <div className="flex flex-col gap-5">
            <SelectField
              form={FORM}
              path="mainLanguage"
              label={t("Language of the main texts")}
              className="sm:max-w-sm"
              value={form.mainLanguage}
              onChange={(mainLanguage) => set({ mainLanguage })}
              options={mainChoices}
              hint={t("The language of these texts. Not set: each widget's language.")}
              refused={refused}
              disabled={readOnly}
            />
            <TextField
              form={FORM}
              path="greeting"
              label={t("Greeting")}
              maxLength={500}
              dir="auto"
              value={form.greeting}
              onChange={(greeting) => set({ greeting })}
              refused={refused}
              disabled={readOnly}
            />
            <AreaField
              form={FORM}
              path="suggestions"
              label={t("Suggested questions")}
              rows={4}
              dir="auto"
              value={form.suggestions}
              onChange={(suggestions) => set({ suggestions })}
              hint={t("One per line, up to 6.")}
              refused={refused}
              disabled={readOnly}
            />
            <div className="grid gap-5 md:grid-cols-2">
              <TextField
                form={FORM}
                path="placeholder"
                label={t("Input placeholder")}
                maxLength={120}
                dir="auto"
                value={form.placeholder}
                onChange={(placeholder) => set({ placeholder })}
                refused={refused}
                disabled={readOnly}
              />
              <TextField
                form={FORM}
                path="disclaimer"
                label={t("Disclaimer")}
                maxLength={300}
                dir="auto"
                value={form.disclaimer}
                onChange={(disclaimer) => set({ disclaimer })}
                refused={refused}
                disabled={readOnly}
              />
            </div>
          </div>
        }
        version={(code) => <VersionFields code={code} form={form} set={set} refused={refused} readOnly={readOnly} ctx={ctx} installation={installation} />}
      />
      <Group legend={t("Suggested questions: also show")} intro={t("These show only when the sources answer them, up to 6 suggested questions in all.")}>
        <SelectField
          form={FORM}
          path="suggestionSources.feedSourceId"
          label={t("Feed of suggested questions")}
          className="sm:max-w-sm"
          value={form.feedSourceId}
          onChange={(feedSourceId) => set({ feedSourceId })}
          options={feedChoices}
          hint={feeds.length ? t("Its questions come after the ones typed here.") : t("Add a feed under Knowledge, as Suggested questions (feed).")}
          refused={refused}
          disabled={readOnly}
        />
        <CheckField
          path="suggestionSources.verifiedAnswers"
          label={t("The verified answers people use most (cited for at least 3 people in the last 30 days), as the team wrote their question")}
          hint={`${t("Only answers in sources everyone may read.")} ${t("Answers saved before version 1.0.43 are not marked as a person's words: before turning this on, check that the first question line of each reads as your team would ask it.")}`}
          checked={form.verifiedAnswers}
          onChange={(verifiedAnswers) => set({ verifiedAnswers })}
          disabled={readOnly}
        />
      </Group>
      {assistant ? <SuggestionsSeen assistant={assistant} readOnly={readOnly} /> : null}
    </div>
  );
}

export function KnowledgeSection({ form, set, data, refused, readOnly }: SectionProps) {
  const { t, plural } = useI18n();
  // A feed of suggested questions holds no knowledge: it is chosen under Texts for visitors.
  const sources = data.sources.filter((s) => s.type !== "suggestions");
  const quotes = QUOTES_FLOORS.map(([v, l]) => [v, t(l)] as const) as (readonly [string, string])[];
  if (!QUOTES_FLOORS.some(([v]) => v === form.quotesFloor)) quotes.push([form.quotesFloor, t("Custom: {0}", form.quotesFloor)]);
  return (
    <div className="flex flex-col gap-5">
      <ItemChecks
        path="sourceIds"
        legend={t("Knowledge sources")}
        items={sources.map((s) => ({
          id: s.id,
          name: s.name,
          badges: [{ text: s.access.join(", ") }],
          note: s.documentCount ? plural(s.documentCount, "{0} document", "{0} documents") : undefined,
        }))}
        value={form.sourceIds}
        onChange={(sourceIds) => set({ sourceIds })}
        empty={
          <>
            {t("No sources yet.")} <PageLink pageId="knowledge">{t("Add knowledge")}</PageLink>
          </>
        }
        refused={refused}
        disabled={readOnly}
      >
        <CheckField
          path="groundedOnly"
          label={t("Answer only from knowledge sources (recommended for support)")}
          checked={form.groundedOnly}
          onChange={(groundedOnly) => set({ groundedOnly })}
          disabled={readOnly}
        />
      </ItemChecks>
      <Group legend={t("Answers without an AI model")}>
        <SelectField
          form={FORM}
          path="style.quotesMinRelevance"
          label={t("Answers without an AI model")}
          className="sm:max-w-md"
          value={form.quotesFloor}
          onChange={(quotesFloor) => set({ quotesFloor })}
          options={quotes}
          hint={t("How closely a passage must match the question to be quoted.")}
          refused={refused}
          disabled={readOnly}
        />
        <p className="text-sm text-muted-foreground">
          {t(
            "Without a model the assistant quotes a passage only when it covers enough of the question's words: a word in its title or heading counts fully, a word only in its text half, and at least one must be in the title or heading (Lenient: a quarter; Strict: half). If the server allows it, a passage very close in meaning is quoted too, for example for questions in other languages. Otherwise it says nothing was found.",
          )}
        </p>
      </Group>
      <ItemChecks
        path="playbookIds"
        legend={t("Playbooks")}
        items={data.playbooks.map((p) => ({ id: p.id, name: p.title, code: p.name, badges: p.enabled ? [] : [{ text: t("disabled") }] }))}
        value={form.playbookIds}
        onChange={(playbookIds) => set({ playbookIds })}
        empty={t("No playbooks yet. Write them under Playbooks.")}
        refused={refused}
        disabled={readOnly}
      />
    </div>
  );
}

/** Official websites (1.0.50) and national law texts (1.0.54): what the assistant may read beyond the organisation's sources. */
export function OfficialSection({ form, set, refused, readOnly, assistant }: SectionProps) {
  const { t } = useI18n();
  const domainProblem = React.useCallback(
    (text: string) => {
      const bad = badDomains(text);
      return bad.length ? t("Line {0} is not a website: write a domain such as comune.example.it.", bad[0]!.toLocaleString()) : "";
    },
    [t],
  );
  const domains = lines(form.officialDomains);
  useListRule("officialSources.domains", form.officialDomains, "officialSources.domains", domainProblem);
  const missingFromList = PUBLIC_ADMINISTRATION_DOMAINS.filter((d) => !domains.includes(d)).length;
  return (
    <div className="flex flex-col gap-5">
      <SwitchField
        path="officialSources.enabled"
        label={t("Search official websites")}
        hint={t(
          "When your own sources do not answer, the assistant may search these public websites (national rules, fees, documents and procedures) and cite them as official sites outside yours. Each search goes through the web search of the AI model provider, which sees the search words and charges for it.",
        )}
        checked={form.officialEnabled}
        onChange={(officialEnabled) => set({ officialEnabled })}
        disabled={readOnly}
      />
      <div className="flex flex-col gap-3">
        <AreaField
          form={FORM}
          path="officialSources.domains"
          label={t("Official websites")}
          rows={6}
          dir="ltr"
          spellCheck={false}
          placeholder={"comune.example.it\nregione.example.it"}
          value={form.officialDomains}
          onChange={(officialDomains) => set({ officialDomains })}
          hint={
            form.officialEnabled && !domains.length
              ? t("Switched on without websites, it does not search. One domain per line, up to 40: a domain covers its subdomains.")
              : t("One domain per line, up to 40: a domain covers its subdomains.")
          }
          refused={refused}
          disabled={readOnly}
        />
        {readOnly ? null : (
          <div className="flex flex-col items-start gap-1">
            <Button type="button" variant="outline" size="sm" wrap disabled={!missingFromList} onClick={() => set({ officialDomains: withPublicAdministration(form.officialDomains) })}>
              <ListPlus aria-hidden="true" />
              {t("Use the public administration list")}
            </Button>
            <p className="text-sm text-muted-foreground">
              {missingFromList
                ? t("Adds the national sites citizens ask a Comune about (laws, documents, residence, taxes, benefits, vehicles, health, school). Add your region's site by hand.")
                : t("Every site of the public administration list is already here.")}
            </p>
          </div>
        )}
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          form={FORM}
          path="officialSources.perConversation"
          label={t("Searches per conversation")}
          type="number"
          inputMode="numeric"
          min={1}
          max={10}
          step={1}
          required
          value={form.officialPerConversation}
          onChange={(officialPerConversation) => set({ officialPerConversation })}
          hint={t("From 1 to 10.")}
          refused={refused}
          disabled={readOnly}
        />
        <TextField
          form={FORM}
          path="officialSources.perDay"
          label={t("Searches per day")}
          type="number"
          inputMode="numeric"
          min={1}
          max={5000}
          step={1}
          required
          value={form.officialPerDay}
          onChange={(officialPerDay) => set({ officialPerDay })}
          hint={t("For this assistant, all conversations together (UTC day). From 1 to 5,000.")}
          refused={refused}
          disabled={readOnly}
        />
      </div>
      <SwitchField
        path="lawSources.enabled"
        label={t("Read national law texts")}
        hint={t(
          "When your own sources do not answer a question a national law governs, the assistant reads the article in force from the national database of laws and answers from it, with the article's link. Only the act and the article are sent, never the visitor's words.",
        )}
        checked={form.lawEnabled}
        onChange={(lawEnabled) => set({ lawEnabled })}
        disabled={readOnly}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          form={FORM}
          path="lawSources.perConversation"
          label={t("Articles per conversation")}
          type="number"
          inputMode="numeric"
          min={1}
          max={20}
          step={1}
          required
          value={form.lawPerConversation}
          onChange={(lawPerConversation) => set({ lawPerConversation })}
          hint={t("From 1 to 20.")}
          refused={refused}
          disabled={readOnly}
        />
        <TextField
          form={FORM}
          path="lawSources.perDay"
          label={t("Articles per day")}
          type="number"
          inputMode="numeric"
          min={1}
          max={5000}
          step={1}
          required
          value={form.lawPerDay}
          onChange={(lawPerDay) => set({ lawPerDay })}
          hint={t("For this assistant, all conversations together (UTC day). From 1 to 5,000.")}
          refused={refused}
          disabled={readOnly}
        />
      </div>
      <LawArticlesNote assistant={assistant} />
    </div>
  );
}

/** The articles chosen for common questions, set through the API: said, kept as saved. */
export function LawArticlesNote({ assistant }: { assistant: Assistant | null }) {
  const { plural } = useI18n();
  const n = assistant?.lawSources?.articles.length ?? 0;
  if (!n) return null;
  return (
    <Alert variant="info">
      <Info aria-hidden="true" />
      <AlertDescription>{plural(n, "{0} article is chosen for common questions and read first when a question fits; it is kept as it is.", "{0} articles are chosen for common questions and read first when a question fits; they are kept as they are.")}</AlertDescription>
    </Alert>
  );
}

export function AnswersSection({ form, set, data, refused, readOnly }: SectionProps) {
  const { t, lang } = useI18n();
  // The languages whose built-in visitor texts change with the form of address (GET /defaults).
  const changes = form.address === "formal" || form.address === "informal" ? (data.installation?.address[form.address] ?? []) : [];
  return (
    <div className="flex flex-col gap-5">
      <Group legend={t("Style")}>
        <div className="grid gap-5 md:grid-cols-3">
          <SelectField form={FORM} path="style.tone" label={t("Tone")} value={form.tone} onChange={(tone) => set({ tone })} options={labelOf(t, TONES)} refused={refused} disabled={readOnly} />
          <SelectField form={FORM} path="style.length" label={t("Answer length")} value={form.length} onChange={(length) => set({ length })} options={labelOf(t, LENGTHS)} refused={refused} disabled={readOnly} />
          <SelectField
            form={FORM}
            path="style.address"
            label={t("Form of address")}
            value={form.address}
            onChange={(address) => set({ address })}
            options={labelOf(t, ADDRESSES)}
            refused={refused}
            disabled={readOnly}
          />
        </div>
        <p className="text-sm text-muted-foreground">
          {t("The form of address applies to answers in every language, apart from the tone.")}{" "}
          {changes.length
            ? t("The built-in texts visitors read change with it in: {0}.", new Intl.ListFormat(lang, { type: "conjunction" }).format(changes.map((c) => languageName(c, data.installation))))
            : null}
        </p>
        <TextField
          form={FORM}
          path="style.timeZone"
          label={t("Time zone")}
          className="sm:max-w-sm"
          maxLength={64}
          placeholder={t("visitor's time zone")}
          list="assistant-time-zones"
          dir="ltr"
          value={form.timeZone}
          onChange={(timeZone) => set({ timeZone })}
          hint={t("For example Europe/Rome. Empty: the visitor's time zone.")}
          refused={refused}
          disabled={readOnly}
        />
        <TimeZones />
      </Group>
      <Group legend={t("Behavior")}>
        <CheckField path="followUps" label={t("Suggest follow-up questions after answers")} checked={form.followUps} onChange={(followUps) => set({ followUps })} disabled={readOnly} />
        <CheckField
          path="redactPii"
          label={t("Mask personal data: e-mails, phone numbers, tax codes, VAT numbers, card numbers and IBANs")}
          checked={form.redactPii}
          onChange={(redactPii) => set({ redactPii })}
          disabled={readOnly}
        />
        <CheckField
          path="memory"
          label={t("Remember signed-in users across conversations (they can see and erase it in the widget)")}
          checked={form.memory}
          onChange={(memory) => set({ memory })}
          disabled={readOnly}
        />
      </Group>
    </div>
  );
}

/** The time zones the browser knows, offered as the field is typed. */
function TimeZones() {
  const zones = React.useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
    } catch {
      return [];
    }
  }, []);
  return (
    <datalist id="assistant-time-zones">
      {zones.map((z) => (
        <option key={z} value={z} />
      ))}
    </datalist>
  );
}

export function HandoffSection({ form, set, refused, readOnly }: SectionProps) {
  const { t } = useI18n();
  const off = !form.handoffEnabled;
  return (
    <div className="flex flex-col gap-5">
      <SwitchField
        path="handoff.enabled"
        label={t("Offer “Talk to a person”")}
        hint={t("Requests appear in the Inbox, and reach the handoff.requested webhook if you use one.")}
        checked={form.handoffEnabled}
        onChange={(handoffEnabled) => set({ handoffEnabled })}
        disabled={readOnly}
      />
      {off ? <p className="text-sm text-muted-foreground">{t("Switched off: the settings below are kept and apply when it is on.")}</p> : null}
      <TextField
        form={FORM}
        path="handoff.message"
        label={t("Message shown to the person")}
        maxLength={1000}
        dir="auto"
        value={form.handoffMessage}
        onChange={(handoffMessage) => set({ handoffMessage })}
        hint={t("Left as suggested, each person reads it in their own language.")}
        refused={refused}
        disabled={readOnly}
      />
      <div className="grid gap-5 md:grid-cols-2">
        <TextField
          form={FORM}
          path="handoff.label"
          label={t("Button label")}
          maxLength={60}
          placeholder={t("Talk to a person")}
          dir="auto"
          value={form.handoffLabel}
          onChange={(handoffLabel) => set({ handoffLabel })}
          refused={refused}
          disabled={readOnly}
        />
        <TextField
          form={FORM}
          path="handoff.agentName"
          label={t("Team name people see")}
          maxLength={80}
          placeholder={t("Support team")}
          dir="auto"
          value={form.handoffAgentName}
          onChange={(handoffAgentName) => set({ handoffAgentName })}
          hint={t("When the person answering has no name of their own. Empty: “Support team”, in the person's language.")}
          refused={refused}
          disabled={readOnly}
        />
      </div>
      <CheckField
        path="handoff.confirm"
        label={t("Ask for confirmation before handing over to a person")}
        hint={t("A card with Yes and No: nothing reaches the team before Yes.")}
        checked={form.handoffConfirm}
        onChange={(handoffConfirm) => set({ handoffConfirm })}
        disabled={readOnly}
      />
      <Group legend={t("When nobody answers")}>
        <div className="grid gap-5 md:grid-cols-2">
          <TextField
            form={FORM}
            path="handoff.waitMinutes"
            label={t("Maximum wait (minutes)")}
            type="number"
            inputMode="numeric"
            min={1}
            max={60}
            step={1}
            required
            value={form.handoffWaitMinutes}
            onChange={(handoffWaitMinutes) => set({ handoffWaitMinutes })}
            hint={t("From 1 to 60. Then the request ends and the person reads that the team is busy.")}
            refused={refused}
            disabled={readOnly}
          />
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">{t("After the wait")}</p>
            <p className="text-sm">{t("Show the office's contacts")}</p>
            <p className="text-sm text-muted-foreground">{t("The contact link, phone and e-mail below, as buttons.")}</p>
          </div>
        </div>
        <TextField
          form={FORM}
          path="handoff.url"
          label={t("Contact link (optional)")}
          type="url"
          maxLength={2048}
          placeholder="https://example.org/contatti"
          dir="ltr"
          value={form.handoffUrl}
          onChange={(handoffUrl) => set({ handoffUrl })}
          refused={refused}
          disabled={readOnly}
        />
        <div className="grid gap-5 md:grid-cols-2">
          <TextField
            form={FORM}
            path="handoff.phone"
            label={t("Office phone (optional)")}
            type="tel"
            maxLength={40}
            pattern="\+?[0-9][0-9 \(\)\.\/\-]*"
            placeholder="+39 06 1234 5678"
            dir="ltr"
            value={form.handoffPhone}
            onChange={(handoffPhone) => set({ handoffPhone })}
            refused={refused}
            disabled={readOnly}
          />
          <TextField
            form={FORM}
            path="handoff.email"
            label={t("Office e-mail (optional)")}
            type="email"
            maxLength={320}
            placeholder="info@example.org"
            dir="ltr"
            value={form.handoffEmail}
            onChange={(handoffEmail) => set({ handoffEmail })}
            refused={refused}
            disabled={readOnly}
          />
        </div>
      </Group>
    </div>
  );
}

export function SafetySection({ form, set, refused, readOnly }: SectionProps) {
  const { t } = useI18n();
  useListRule("guardrails.blockedTerms", form.blockedTerms, "guardrails.blockedTerms");
  useListRule("guardrails.blockedTopics", form.blockedTopics, "guardrails.blockedTopics");
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-5 md:grid-cols-2">
        <AreaField
          form={FORM}
          path="guardrails.blockedTerms"
          label={t("Blocked terms")}
          rows={4}
          placeholder={t("One word or phrase per line")}
          value={form.blockedTerms}
          onChange={(blockedTerms) => set({ blockedTerms })}
          hint={t("Questions containing one are refused without calling the model.")}
          refused={refused}
          disabled={readOnly}
        />
        <AreaField
          form={FORM}
          path="guardrails.blockedTopics"
          label={t("Blocked topics")}
          rows={4}
          placeholder={t("e.g. medical diagnosis\ncompetitor products")}
          value={form.blockedTopics}
          onChange={(blockedTopics) => set({ blockedTopics })}
          hint={t("Checked by a classifier on the fast model.")}
          refused={refused}
          disabled={readOnly}
        />
      </div>
      <CheckField
        path="guardrails.moderation"
        label={t("Refuse harmful requests (violence, weapons, self-harm, sexual content, hate, illegal activity)")}
        checked={form.moderation}
        onChange={(moderation) => set({ moderation })}
        disabled={readOnly}
      />
      <CheckField
        path="guardrails.promptInjection"
        label={t("Refuse attempts to override the instructions or reveal the prompt")}
        checked={form.promptInjection}
        onChange={(promptInjection) => set({ promptInjection })}
        disabled={readOnly}
      />
      <CheckField
        path="guardrails.checkAnswers"
        label={t("Replace answers that contain a blocked term")}
        checked={form.checkAnswers}
        onChange={(checkAnswers) => set({ checkAnswers })}
        disabled={readOnly}
      />
      <TextField
        form={FORM}
        path="guardrails.refusalMessage"
        label={t("Refusal message")}
        maxLength={1000}
        dir="auto"
        value={form.refusalMessage}
        onChange={(refusalMessage) => set({ refusalMessage })}
        hint={t("Left as suggested, each person reads it in their own language.")}
        refused={refused}
        disabled={readOnly}
      />
    </div>
  );
}

export function AdvancedSection({ form, set, data, refused, readOnly }: SectionProps) {
  const { t, plural, lang } = useI18n();
  const n = (x: number) => x.toLocaleString(lang);
  return (
    <div className="flex flex-col gap-5">
      <Group legend={t("Knowledge search")}>
        <CheckField
          path="queryRewrite"
          label={t("Understand follow-up questions in context (query rewriting)")}
          checked={form.queryRewrite}
          onChange={(queryRewrite) => set({ queryRewrite })}
          disabled={readOnly}
        />
        <CheckField
          path="agenticSearch"
          label={t("Let the model run extra knowledge searches")}
          checked={form.agenticSearch}
          onChange={(agenticSearch) => set({ agenticSearch })}
          disabled={readOnly}
        />
      </Group>
      <ItemChecks
        path="actionIds"
        legend={t("Actions (tools)")}
        items={data.actions.map((a) => ({
          id: a.id,
          name: a.title,
          code: a.name,
          badges: [...(a.confirm ? [{ text: t("asks first"), tone: "warning" as const }] : []), ...(a.enabled ? [] : [{ text: t("disabled") }])],
        }))}
        value={form.actionIds}
        onChange={(actionIds) => set({ actionIds })}
        empty={t("No actions yet. Create them under Actions.")}
        refused={refused}
        disabled={readOnly}
      />
      <ItemChecks
        path="mcpServerIds"
        legend={t("MCP servers")}
        items={data.mcpServers.map((m) => {
          // In use: approved as listed now, allowed and the server on (the API says how a call runs only for those).
          const inUse = m.tools.filter((x) => typeof x.confirm === "boolean").length;
          const total = m.tools.length;
          return {
            id: m.id,
            name: m.title,
            note: total ? (isOne(lang, total) ? t("{0} of 1 tool in use", n(inUse)) : t("{0} of {1} tools in use", n(inUse), n(total))) : t("{0} tools", n(0)),
            badges: [
              ...(m.pendingTools ? [{ text: plural(m.pendingTools, "1 tool to approve", "{0} tools to approve"), tone: "warning" as const }] : []),
              ...(m.lastError ? [{ text: t("error"), tone: "destructive" as const }] : []),
              ...(m.enabled ? [] : [{ text: t("disabled") }]),
            ],
          };
        })}
        value={form.mcpServerIds}
        onChange={(mcpServerIds) => set({ mcpServerIds })}
        empty={t("None connected. Add them under MCP servers.")}
        refused={refused}
        disabled={readOnly}
      />
      <Group legend={t("Page tools")}>
        <CheckField path="clientTools" label={t("Accept tools registered by the host page")} checked={form.clientTools} onChange={(clientTools) => set({ clientTools })} disabled={readOnly} />
      </Group>
    </div>
  );
}

/** Which category each setting is in, by its key in the API (a diff row's key, or a refused value's path). */
export function sectionOf(path: string): SectionKey {
  const [head, part] = path.split(".");
  if (head === "handoff" && part === "messages") return "texts";
  switch (head) {
    case "name":
    case "instructions":
    case "modelAlias":
    case "templateId":
      return "general";
    case "mainLanguage":
    case "greeting":
    case "suggestions":
    case "placeholder":
    case "disclaimer":
    case "texts":
    case "suggestionSources":
      return "texts";
    case "sourceIds":
    case "groundedOnly":
    case "playbookIds":
      return "knowledge";
    case "officialSources":
    case "lawSources":
      return "official";
    case "style":
      return part === "quotesMinRelevance" ? "knowledge" : "answers";
    case "followUps":
    case "redactPii":
    case "memory":
      return "answers";
    case "handoff":
      return "handoff";
    case "guardrails":
      return "safety";
    default:
      return "advanced";
  }
}
