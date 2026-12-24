/**
 * The settings of an API source and of a feed of suggested questions (views/knowledge.js apiSettings, feedSettings):
 * headers (write-only), where the items are, which fields make a document or a question, and a test that reads the
 * first page without saving anything. What every such source needs is shown (ApiSettings, FeedSettings); what has a
 * good default or serves some APIs only goes under the source form's «Impostazioni avanzate» (ApiAdvanced,
 * FeedAdvanced), after the settings every crawled source has there.
 */
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import type { ApiSourceTestResult, KnowledgeSource, SuggestionFeedTestResult } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@m-ai-a/ui/components/table";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle } from "lucide-react";
import { intoView } from "../../inView";
import { api, ApiError } from "../../session/api";
import { ErrorNotice, TechnicalDetails } from "../../shell/ErrorNotice";
import { FORM_STACK, FormRow } from "../../shell/form";
import { AreaField, SelectField, TextField, type Refused } from "../../shell/formFields";
import { LongText } from "../../shell/LongText";
import { apiValue, feedValue, parseHeaders, type ApiForm, type FeedForm, type Pagination } from "./sourceForm";
import { FEED_SKIPS, readProblem } from "./sourceWords";

interface Props<T> {
  form: string;
  value: T;
  onChange: (v: T) => void;
  source: KnowledgeSource | null;
  currentUrl: string;
  headersWrong: boolean;
  refused: Refused;
  /** Test pressed with no address: the form says so on the URL field and focuses it. */
  onNoUrl: () => void;
}

const PAGED: readonly Pagination[] = ["page", "offset", "cursor"];

/** The API paths of the fields shown outside «Impostazioni avanzate»: a refusal of any other opens it. */
const BASIC = ["type", "url", "name", "description", "access", "config.headers", "config.itemsPath", "config.fields.title", "config.fields.body", "feed.headers", "feed.itemsPath", "feed.fields.text"];
export const isBasicPath = (path: string) => BASIC.some((b) => path === b || path.startsWith(`${b}.`)) || path === "config.fields" || path === "feed.fields";

/** A test refused: the API's own code in words when there is one, else the console's words for the error. */
function TestError({ error }: { error: unknown }) {
  const { t } = useI18n();
  const d = error instanceof ApiError && error.details && !Array.isArray(error.details) ? error.details : {};
  const why = readProblem(t, d.code ?? d.reason, d.status, d.seconds);
  if (!why) return <ErrorNotice error={error} />;
  return (
    <Alert variant="destructive" role="alert">
      <AlertCircle />
      <AlertDescription>
        <p>{why}</p>
        <TechnicalDetails text={error instanceof Error ? error.message : null} />
      </AlertDescription>
    </Alert>
  );
}

/** Where the list is in the response: the same field, and the same words, for an API and a feed. */
function ItemsPathField({ form, path, value, onChange, refused }: { form: string; path: string; value: string; onChange: (v: string) => void; refused: Refused }) {
  const { t } = useI18n();
  return (
    <TextField
      form={form}
      path={path}
      label={t("Items path (optional)")}
      placeholder={t("e.g. {0}", "data.items")}
      spellCheck={false}
      value={value}
      onChange={onChange}
      hint={t("Where the list is in the response. Empty: the response is the list itself.")}
      refused={refused}
    />
  );
}

/**
 * Test reads the first page, by the classic console's name («Prova l'API», «Prova il feed»). It is never off: pressed
 * with no address, the URL field says so and takes the focus, as Upload does with no file (GOV.UK: no disabled buttons;
 * the console's pattern).
 */
function TestButton({ label, url, pending, onTest, onNoUrl }: { label: string; url: string; pending: boolean; onTest: () => void; onNoUrl: () => void }) {
  return (
    <div>
      <Button type="button" variant="outline" disabled={pending} onClick={() => (url.trim() ? onTest() : onNoUrl())}>
        {pending ? <Spinner aria-hidden="true" /> : null}
        {label}
      </Button>
    </div>
  );
}

function HeadersField({ form, path, value, onChange, names, unreadable, wrong, example, refused }: {
  form: string;
  path: string;
  value: string;
  onChange: (v: string) => void;
  names: string[] | undefined;
  unreadable: boolean | undefined;
  wrong: boolean;
  example: string;
  refused: Refused;
}) {
  const { t } = useI18n();
  const marked = wrong ? new Map(refused).set(path, t("Enter the headers as a JSON object of texts, for example {0}.", example)) : refused;
  return (
    <AreaField
      form={form}
      path={path}
      label={t("Headers (optional)")}
      rows={2}
      spellCheck={false}
      autoComplete="off"
      placeholder={t("e.g. {0}", example)}
      value={value}
      onChange={onChange}
      hint={
        unreadable ? (
          <span className="text-destructive">{t("Headers not readable: enter them again.")}</span>
        ) : names?.length ? (
          t("Configured: {0}. Leave empty to keep them.", names.join(", "))
        ) : (
          t("For an API key or token: stored encrypted, never shown again.")
        )
      }
      more={t("A JSON object of texts, sent with each request (GET). Stored encrypted and never shown again: to change them, write them all again.")}
      refused={marked}
    />
  );
}

export function ApiSettings({ form, value: a, onChange, source, currentUrl, headersWrong, refused, onNoUrl }: Props<ApiForm>) {
  const { t, plural } = useI18n();
  const set = (patch: Partial<ApiForm>) => onChange({ ...a, ...patch });
  const c = source?.config;
  const test = useMutation({
    mutationFn: () => {
      const headers = parseHeaders(a.headers);
      return api<ApiSourceTestResult>("/v1/admin/sources/test-api", {
        method: "POST",
        body: { url: currentUrl.trim(), config: apiValue(a, headers.ok ? headers.value : undefined), ...(source ? { sourceId: source.id } : {}) },
      });
    },
  });
  const f = (path: string) => `config.${path}`;
  return (
    <FieldSet className={FORM_STACK}>
      <FieldLegend>{t("API settings")}</FieldLegend>
      <HeadersField
        form={form}
        path={f("headers")}
        value={a.headers}
        onChange={(headers) => set({ headers })}
        names={c?.headerNames}
        unreadable={c?.headersUnreadable}
        wrong={headersWrong}
        example={'{ "Authorization": "Bearer …" }'}
        refused={refused}
      />
      <ItemsPathField form={form} path={f("itemsPath")} value={a.itemsPath} onChange={(itemsPath) => set({ itemsPath })} refused={refused} />
      <FormRow>
        <TextField form={form} path={f("fields.title")} label={t("Title field")} required spellCheck={false} placeholder={t("e.g. {0}", "title")} value={a.title} onChange={(title) => set({ title })} refused={refused} />
        <TextField
          form={form}
          path={f("fields.body")}
          label={t("Content fields")}
          required
          spellCheck={false}
          placeholder={t("e.g. {0}", "body, summary")}
          value={a.body}
          onChange={(body) => set({ body })}
          hint={t("One or more, comma-separated, joined in this order.")}
          refused={refused}
        />
      </FormRow>
      {/* Test and what it read, one item of the form: the live region stays in place, empty and without a gap
          until a result arrives. */}
      <div className="flex flex-col">
      <TestButton label={t("Test the API")} url={currentUrl} pending={test.isPending} onTest={() => test.mutate()} onNoUrl={onNoUrl} />
      <div aria-live="polite" className="flex flex-col gap-2 not-empty:mt-3">
        {test.isPending ? <p className="text-sm text-muted-foreground">{t("Reading the API…")}</p> : null}
        {test.isError ? (
          <div ref={intoView}>
            <TestError error={test.error} />
          </div>
        ) : null}
        {test.isSuccess ? (
          <div ref={intoView} className="flex flex-col gap-2">
            <p className="text-sm">
              {plural(test.data.itemCount, "{0} item in the first page. The first documents, as they will be stored:", "{0} items in the first page. The first documents, as they will be stored:")}
            </p>
            {test.data.documents.length ? (
              test.data.documents.map((d) => (
                <div key={d.externalId} className="rounded-lg border bg-card p-3 text-sm" dir="auto">
                  <p className="font-medium wrap-anywhere"><LongText>{d.title}</LongText></p>
                  <p className="wrap-anywhere text-muted-foreground">
                    <LongText>
                      {[
                        d.url,
                        d.published ? t("published {0}", d.published) : null,
                        d.eventStart ? t("event {0}", d.eventEnd ? `${d.eventStart} – ${d.eventEnd}` : d.eventStart) : null,
                        `id: ${d.externalId}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </LongText>
                  </p>
                  <pre className="mt-2 max-h-56 overflow-auto font-mono text-xs break-words whitespace-pre-wrap">{d.content}</pre>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">{t("No item yields a document: check the title and content fields.")}</p>
            )}
          </div>
        ) : null}
      </div>
      </div>
    </FieldSet>
  );
}

/** An API source's settings with a good default, or for some APIs only: under «Impostazioni avanzate». */
export function ApiAdvanced({ form, value: a, onChange, refused }: Pick<Props<ApiForm>, "form" | "value" | "onChange" | "refused">) {
  const { t } = useI18n();
  const set = (patch: Partial<ApiForm>) => onChange({ ...a, ...patch });
  const paged = PAGED.includes(a.pagination);
  const f = (path: string) => `config.${path}`;
  const dateOrders = [
    ["dmy", t("Day first (31/12/2026)")],
    ["mdy", t("Month first (12/31/2026)")],
  ] as const;
  const pagings = [
    ["none", t("No pagination")],
    ["page", t("Page number")],
    ["offset", t("Offset")],
    ["cursor", t("Cursor")],
    ["nextUrl", t("Next page URL")],
  ] as const;
  return (
    <>
      <FormRow>
        <TextField
          form={form}
          path={f("fields.id")}
          label={t("ID field (optional)")}
          spellCheck={false}
          placeholder={t("e.g. {0}", "id")}
          value={a.id}
          onChange={(id) => set({ id })}
          hint={t("A stable key of each item. Empty: title and date.")}
          refused={refused}
        />
        <TextField form={form} path={f("fields.url")} label={t("URL field (optional)")} spellCheck={false} placeholder={t("e.g. {0}", "link")} value={a.url} onChange={(url) => set({ url })} refused={refused} />
      </FormRow>
      <FormRow>
        <TextField form={form} path={f("fields.published")} label={t("Publication date field (optional)")} spellCheck={false} placeholder={t("e.g. {0}", "date")} value={a.published} onChange={(published) => set({ published })} refused={refused} />
        <TextField form={form} path={f("fields.modified")} label={t("Last update field (optional)")} spellCheck={false} placeholder={t("e.g. {0}", "updated_at")} value={a.modified} onChange={(modified) => set({ modified })} refused={refused} />
      </FormRow>
      <FormRow>
        <TextField
          form={form}
          path={f("fields.eventDate")}
          label={t("Event date field (optional)")}
          spellCheck={false}
          placeholder={t("e.g. {0}", "start_date")}
          value={a.eventDate}
          onChange={(eventDate) => set({ eventDate })}
          hint={t("Lets the assistant list and count the events of a period.")}
          more={t("The field with the event's date, or its first and last day: 2026-12-19, 19 dicembre 2026, Sat, Dec 19 2026 - Sun, Dec 20 2026.")}
          refused={refused}
        />
        <TextField
          form={form}
          path={f("fields.eventEnd")}
          label={t("Event end field (optional)")}
          spellCheck={false}
          placeholder={t("e.g. {0}", "end_date")}
          value={a.eventEnd}
          onChange={(eventEnd) => set({ eventEnd })}
          hint={t("When the API gives the event's last day in a field of its own.")}
          refused={refused}
        />
      </FormRow>
      <TextField
        form={form}
        path={f("eventsUrl")}
        label={t("Events page (optional)")}
        type="url"
        placeholder={t("e.g. {0}", "https://www.example.com/events")}
        value={a.eventsUrl}
        onChange={(eventsUrl) => set({ eventsUrl })}
        hint={t("The assistant gives it when a period has more events than it lists.")}
        refused={refused}
      />
      <FormRow whole={dateOrders.map(([, l]) => l)}>
        <SelectField
          form={form}
          path={f("dateOrder")}
          label={t("Date order")}
          value={a.dateOrder}
          onChange={(dateOrder) => set({ dateOrder })}
          options={dateOrders}
          hint={t("How 05/01/2026 is read.")}
          more={t("ISO dates (2026-01-05) and Unix times are read either way. A date inside other text (Thu, 01/15/2026 - 11:40) is read when it is the only one there.")}
          refused={refused}
        />
        <SelectField
          form={form}
          path={f("bodyFormat")}
          label={t("Content format")}
          value={a.bodyFormat}
          onChange={(bodyFormat) => set({ bodyFormat })}
          options={[
            ["text", t("Plain text")],
            ["markdown", t("Markdown")],
            ["html", t("HTML")],
          ]}
          refused={refused}
        />
      </FormRow>
      <TextField
        form={form}
        path={f("urlTemplate")}
        label={t("URL template (optional)")}
        spellCheck={false}
        value={a.urlTemplate}
        onChange={(urlTemplate) => set({ urlTemplate })}
        // The example in the hint, whole on a phone, where a placeholder would cut its {{id}}.
        hint={t("For items without their own address, e.g. {0}", "https://example.com/news/{{id}}")}
        refused={refused}
      />
      <AreaField
        form={form}
        path={f("template")}
        label={t("Document template (optional)")}
        rows={3}
        spellCheck={false}
        placeholder={t("e.g. {0}", "# {{title}}\n\n{{body}}")}
        value={a.template}
        onChange={(template) => set({ template })}
        hint={t("Empty: the title, then the content fields.")}
        more={t("The document text, with {{field}} placeholders (dotted paths allowed); {{field|url}} reads a field as a link, without HTML.")}
        refused={refused}
      />
      <FormRow whole={pagings.map(([, l]) => l)}>
        <SelectField form={form} path={f("pagination.type")} label={t("Pagination")} value={a.pagination} onChange={(pagination) => set({ pagination })} options={pagings} refused={refused} />
        {paged ? (
          <TextField form={form} path={f("pagination.param")} label={t("Query parameter (optional)")} spellCheck={false} placeholder={a.pagination} data-placeholder="default" value={a.param} onChange={(param) => set({ param })} refused={refused} />
        ) : a.pagination === "nextUrl" ? (
          <TextField
            form={form}
            path={f("pagination.nextPath")}
            label={t("Next page field")}
            required
            spellCheck={false}
            placeholder={t("e.g. {0}", "links.next")}
            value={a.nextPath}
            onChange={(nextPath) => set({ nextPath })}
            refused={refused}
          />
        ) : null}
      </FormRow>
      {paged ? (
        <FormRow>
          <TextField form={form} path={f("pagination.sizeParam")} label={t("Page size parameter (optional)")} spellCheck={false} placeholder={t("e.g. {0}", "per_page")} value={a.sizeParam} onChange={(sizeParam) => set({ sizeParam })} refused={refused} />
          <TextField
            form={form}
            path={f("pagination.size")}
            label={t("Page size (optional)")}
            type="number"
            inputMode="numeric"
            min={1}
            max={1000}
            step={1}
            value={a.size}
            onChange={(size) => set({ size })}
            hint={t("A shorter page is the last one.")}
            refused={refused}
          />
        </FormRow>
      ) : null}
      {a.pagination === "cursor" ? (
        <TextField
          form={form}
          path={f("pagination.cursorPath")}
          label={t("Cursor field")}
          required
          spellCheck={false}
          placeholder={t("e.g. {0}", "meta.next_cursor")}
          value={a.cursorPath}
          onChange={(cursorPath) => set({ cursorPath })}
          refused={refused}
        />
      ) : null}
    </>
  );
}

export function FeedSettings({ form, value: fd, onChange, source, currentUrl, headersWrong, refused, onNoUrl }: Props<FeedForm>) {
  const { t, plural } = useI18n();
  const set = (patch: Partial<FeedForm>) => onChange({ ...fd, ...patch });
  const c = source?.feed;
  const test = useMutation({
    mutationFn: () => {
      const headers = parseHeaders(fd.headers);
      return api<SuggestionFeedTestResult>("/v1/admin/sources/test-feed", {
        method: "POST",
        body: { url: currentUrl.trim(), feed: feedValue(fd, headers.ok ? headers.value : undefined), ...(source ? { sourceId: source.id } : {}) },
      });
    },
  });
  const f = (path: string) => `feed.${path}`;
  return (
    <FieldSet className={FORM_STACK}>
      <FieldLegend>{t("Feed settings")}</FieldLegend>
      <HeadersField
        form={form}
        path={f("headers")}
        value={fd.headers}
        onChange={(headers) => set({ headers })}
        names={c?.headerNames}
        unreadable={c?.headersUnreadable}
        wrong={headersWrong}
        example={'{ "X-Content-Feed-Key": "…" }'}
        refused={refused}
      />
      <FormRow>
        <ItemsPathField form={form} path={f("itemsPath")} value={fd.itemsPath} onChange={(itemsPath) => set({ itemsPath })} refused={refused} />
        <TextField form={form} path={f("fields.text")} label={t("Text field")} required spellCheck={false} placeholder={t("e.g. {0}", "title")} value={fd.text} onChange={(text) => set({ text })} hint={t("The phrase visitors see.")} refused={refused} />
      </FormRow>
      {/* Test and what it read, one item of the form: the live region stays in place, empty and without a gap
          until a result arrives. */}
      <div className="flex flex-col">
      <TestButton label={t("Test the feed")} url={currentUrl} pending={test.isPending} onTest={() => test.mutate()} onNoUrl={onNoUrl} />
      <div aria-live="polite" className="flex flex-col gap-2 not-empty:mt-3">
        {test.isPending ? <p className="text-sm text-muted-foreground">{t("Reading the feed…")}</p> : null}
        {test.isError ? (
          <div ref={intoView}>
            <TestError error={test.error} />
          </div>
        ) : null}
        {test.isSuccess ? (
          <div ref={intoView} className="flex flex-col gap-2">
            <p className="text-sm">{plural(test.data.itemCount, "{0} item read. The first, by rank:", "{0} items read. The first, by rank:")}</p>
            {test.data.items.length ? (
              <div className="rounded-lg border bg-card">
                <Table aria-label={t("Suggested questions")}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("Rank")}</TableHead>
                      <TableHead>{t("Suggested question")}</TableHead>
                      <TableHead>{t("Language")}</TableHead>
                      <TableHead>{t("Used")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {test.data.items.map((i) => (
                      <TableRow key={i.externalId}>
                        <TableCell>{String(i.rank)}</TableCell>
                        <TableCell>
                          <span dir="auto">{i.text || "—"}</span>
                        </TableCell>
                        <TableCell>{i.language}</TableCell>
                        <TableCell>
                          {i.skipped ? (
                            <Badge variant="warning">{t("Skipped: {0}", FEED_SKIPS[i.skipped] ? t(FEED_SKIPS[i.skipped]!) : i.skipped)}</Badge>
                          ) : (
                            <Badge variant="success">
                              <BadgeDot />
                              {t("Used")}
                            </Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t("The feed has no items.")}</p>
            )}
          </div>
        ) : null}
      </div>
      </div>
    </FieldSet>
  );
}

/** A feed's settings with a good default, or for some feeds only: under «Impostazioni avanzate». */
export function FeedAdvanced({ form, value: fd, onChange, refused }: Pick<Props<FeedForm>, "form" | "value" | "onChange" | "refused">) {
  const { t } = useI18n();
  const set = (patch: Partial<FeedForm>) => onChange({ ...fd, ...patch });
  const f = (path: string) => `feed.${path}`;
  return (
    <>
      <FormRow>
        <TextField form={form} path={f("fields.language")} label={t("Language field (optional)")} spellCheck={false} placeholder={t("e.g. {0}", "lang")} value={fd.language} onChange={(language) => set({ language })} refused={refused} />
        <TextField
          form={form}
          path={f("language")}
          label={t("Default language (optional)")}
          maxLength={3}
          spellCheck={false}
          value={fd.fallback}
          onChange={(fallback) => set({ fallback })}
          hint={t("Empty: the installation's language.")}
          refused={refused}
        />
      </FormRow>
      <FormRow>
        <TextField form={form} path={f("fields.rank")} label={t("Rank field (optional)")} spellCheck={false} placeholder={t("e.g. {0}", "data.rank")} value={fd.rank} onChange={(rank) => set({ rank })} hint={t("Lower first. Empty: the order of the list.")} refused={refused} />
        <TextField form={form} path={f("fields.url")} label={t("Page field (optional)")} spellCheck={false} placeholder={t("e.g. {0}", "data.target.url")} value={fd.url} onChange={(url) => set({ url })} hint={t("The page that should answer the question: the check of the sources notes whether the answer quotes it.")} refused={refused} />
      </FormRow>
      <FormRow>
        <TextField form={form} path={f("fields.id")} label={t("ID field (optional)")} spellCheck={false} placeholder={t("e.g. {0}", "id")} value={fd.id} onChange={(id) => set({ id })} refused={refused} />
        <TextField
          form={form}
          path={f("pagination.nextPath")}
          label={t("Next page field (optional)")}
          spellCheck={false}
          placeholder={t("e.g. {0}", "next")}
          value={fd.nextPath}
          onChange={(nextPath) => set({ nextPath })}
          hint={t("Empty: one request.")}
          refused={refused}
        />
      </FormRow>
    </>
  );
}
