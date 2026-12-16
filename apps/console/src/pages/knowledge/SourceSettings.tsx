/**
 * The settings of an API source and of a feed of suggested questions (views/knowledge.js apiSettings, feedSettings):
 * headers (write-only), where the items are, which fields make a document or a question, and a test that reads the
 * first page without saving anything.
 */
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import type { ApiSourceTestResult, KnowledgeSource, SuggestionFeedTestResult } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { FieldDescription, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@m-ai-a/ui/components/table";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle } from "lucide-react";
import { api, ApiError } from "../../session/api";
import { ErrorNotice, TechnicalDetails } from "../../shell/ErrorNotice";
import { AreaField, SelectField, TextField, type Refused } from "./fields";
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
}

const PAGED: readonly Pagination[] = ["page", "offset", "cursor"];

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
      label={t("Headers (JSON, stored encrypted)")}
      rows={2}
      spellCheck={false}
      autoComplete="off"
      placeholder={names?.length ? t("Configured: {0}. Leave empty to keep.", names.join(", ")) : example}
      value={value}
      onChange={onChange}
      hint={unreadable ? <span className="text-destructive">{t("Headers not readable: enter them again.")}</span> : t("For example an API key or bearer token. Never shown again after saving.")}
      refused={marked}
    />
  );
}

export function ApiSettings({ form, value: a, onChange, source, currentUrl, headersWrong, refused }: Props<ApiForm>) {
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
  const paged = PAGED.includes(a.pagination);
  const f = (path: string) => `config.${path}`;
  return (
    <FieldSet>
      <FieldLegend>{t("API settings")}</FieldLegend>
      <FieldDescription>{t("Only GET requests are supported. Put the authentication (API key, bearer token) in the headers.")}</FieldDescription>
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
      <TextField
        form={form}
        path={f("itemsPath")}
        label={t("Items path")}
        placeholder={t("empty = the response is the list")}
        value={a.itemsPath}
        onChange={(itemsPath) => set({ itemsPath })}
        hint={t("Where the list is in the response, as a dotted path (e.g. data.items). Leave empty when the response is the list itself.")}
        refused={refused}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField form={form} path={f("fields.title")} label={t("Title field (required)")} required placeholder="title" value={a.title} onChange={(title) => set({ title })} refused={refused} />
        <TextField
          form={form}
          path={f("fields.body")}
          label={t("Content fields (required)")}
          required
          placeholder="body, summary"
          value={a.body}
          onChange={(body) => set({ body })}
          hint={t("One or more, comma-separated, joined in this order.")}
          refused={refused}
        />
        <TextField
          form={form}
          path={f("fields.id")}
          label={t("ID field (optional)")}
          placeholder="id"
          value={a.id}
          onChange={(id) => set({ id })}
          hint={t("A stable key of each item. Without it, title and date identify the item.")}
          refused={refused}
        />
        <TextField form={form} path={f("fields.url")} label={t("URL field (optional)")} placeholder="link" value={a.url} onChange={(url) => set({ url })} refused={refused} />
        <TextField form={form} path={f("fields.published")} label={t("Publication date field (optional)")} placeholder="date" value={a.published} onChange={(published) => set({ published })} refused={refused} />
        <TextField form={form} path={f("fields.modified")} label={t("Last update field (optional)")} placeholder="updated_at" value={a.modified} onChange={(modified) => set({ modified })} refused={refused} />
        <TextField
          form={form}
          path={f("fields.eventDate")}
          label={t("Event date field (optional)")}
          placeholder="start_date"
          value={a.eventDate}
          onChange={(eventDate) => set({ eventDate })}
          hint={t(
            "For events: the field with the event's date, or its first and last day (2026-12-19, 19 dicembre 2026, Sat, Dec 19 2026 - Sun, Dec 20 2026). The assistant can then list and count the events of a period.",
          )}
          refused={refused}
        />
        <TextField
          form={form}
          path={f("fields.eventEnd")}
          label={t("Event end field (optional)")}
          placeholder="end_date"
          value={a.eventEnd}
          onChange={(eventEnd) => set({ eventEnd })}
          hint={t("When the API gives the event's last day in a field of its own.")}
          refused={refused}
        />
      </div>
      <TextField
        form={form}
        path={f("eventsUrl")}
        label={t("Events page (optional)")}
        type="url"
        placeholder="https://www.example.com/events"
        value={a.eventsUrl}
        onChange={(eventsUrl) => set({ eventsUrl })}
        hint={t("The site's page that lists all events: the assistant gives it when a period has more events than it lists.")}
        refused={refused}
      />
      <SelectField
        form={form}
        path={f("dateOrder")}
        label={t("Date order")}
        value={a.dateOrder}
        onChange={(dateOrder) => set({ dateOrder })}
        options={[
          ["dmy", t("Day first (31/12/2026)")],
          ["mdy", t("Month first (12/31/2026)")],
        ]}
        hint={t(
          "How a date with the year last is read, e.g. 05/01/2026. ISO dates (2026-01-05) and Unix times are read either way. A date inside other text (Thu, 01/15/2026 - 11:40) is read when it is the only one there.",
        )}
        refused={refused}
      />
      <div className="grid gap-5 sm:grid-cols-2">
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
        <TextField
          form={form}
          path={f("urlTemplate")}
          label={t("URL template (optional)")}
          placeholder="https://example.com/news/{{id}}"
          value={a.urlTemplate}
          onChange={(urlTemplate) => set({ urlTemplate })}
          hint={t("For items without their own address, e.g. https://example.com/news/{{id}}.")}
          refused={refused}
        />
      </div>
      <AreaField
        form={form}
        path={f("template")}
        label={t("Document template (optional)")}
        rows={3}
        spellCheck={false}
        placeholder={"# {{title}}\n\n{{body}}"}
        value={a.template}
        onChange={(template) => set({ template })}
        hint={t("The document text, with {{field}} placeholders (dotted paths allowed); {{field|url}} reads a field as a link, without HTML. Empty: the title, then the content fields.")}
        refused={refused}
      />
      <SelectField
        form={form}
        path={f("pagination.type")}
        label={t("Pagination")}
        value={a.pagination}
        onChange={(pagination) => set({ pagination })}
        options={[
          ["none", t("None (one request)")],
          ["page", t("Page number")],
          ["offset", t("Offset")],
          ["cursor", t("Cursor")],
          ["nextUrl", t("Next page URL")],
        ]}
        refused={refused}
      />
      {paged ? (
        <>
          <TextField
            form={form}
            path={f("pagination.param")}
            label={t("Query parameter")}
            placeholder={a.pagination}
            value={a.param}
            onChange={(param) => set({ param })}
            refused={refused}
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField form={form} path={f("pagination.sizeParam")} label={t("Page size parameter (optional)")} placeholder="per_page" value={a.sizeParam} onChange={(sizeParam) => set({ sizeParam })} refused={refused} />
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
          </div>
        </>
      ) : null}
      {a.pagination === "cursor" ? (
        <TextField
          form={form}
          path={f("pagination.cursorPath")}
          label={t("Cursor in the response")}
          required
          placeholder="meta.next_cursor"
          value={a.cursorPath}
          onChange={(cursorPath) => set({ cursorPath })}
          hint={t("Dotted path of the next cursor, e.g. meta.next_cursor.")}
          refused={refused}
        />
      ) : null}
      {a.pagination === "nextUrl" ? (
        <TextField
          form={form}
          path={f("pagination.nextPath")}
          label={t("Next page URL in the response")}
          required
          placeholder="links.next"
          value={a.nextPath}
          onChange={(nextPath) => set({ nextPath })}
          hint={t("Dotted path of the next page's address, e.g. links.next.")}
          refused={refused}
        />
      ) : null}
      <div>
        <Button type="button" variant="outline" disabled={test.isPending || !currentUrl.trim()} onClick={() => test.mutate()}>
          {test.isPending ? <Spinner aria-hidden="true" /> : null}
          {t("Test")}
        </Button>
      </div>
      <div aria-live="polite" className="flex flex-col gap-2">
        {test.isPending ? <p className="text-sm text-muted-foreground">{t("Reading the API…")}</p> : null}
        {test.isError ? <TestError error={test.error} /> : null}
        {test.isSuccess ? (
          <>
            <p className="text-sm">
              {plural(test.data.itemCount, "{0} item in the first page. The first documents, as they will be stored:", "{0} items in the first page. The first documents, as they will be stored:")}
            </p>
            {test.data.documents.length ? (
              test.data.documents.map((d) => (
                <div key={d.externalId} className="rounded-lg border bg-card p-3 text-sm" dir="auto">
                  <p className="font-medium break-words">{d.title}</p>
                  <p className="break-words text-muted-foreground">
                    {[
                      d.url,
                      d.published ? t("published {0}", d.published) : null,
                      d.eventStart ? t("event {0}", d.eventEnd ? `${d.eventStart} – ${d.eventEnd}` : d.eventStart) : null,
                      `id: ${d.externalId}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <pre className="mt-2 max-h-56 overflow-auto font-mono text-xs break-words whitespace-pre-wrap">{d.content}</pre>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">{t("No item yields a document: check the title and content fields.")}</p>
            )}
          </>
        ) : null}
      </div>
    </FieldSet>
  );
}

export function FeedSettings({ form, value: fd, onChange, source, currentUrl, headersWrong, refused }: Props<FeedForm>) {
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
    <FieldSet>
      <FieldLegend>{t("Feed settings")}</FieldLegend>
      <FieldDescription>
        {t("At most 100 items are read, by rank. An item shows only while the assistant's sources answer it. A feed that fails or answers an empty list keeps its last items for 7 days.")}
      </FieldDescription>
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
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField form={form} path={f("itemsPath")} label={t("Items path")} placeholder={t("empty = the response is the list")} value={fd.itemsPath} onChange={(itemsPath) => set({ itemsPath })} refused={refused} />
        <TextField form={form} path={f("fields.text")} label={t("Text field")} required placeholder="title" value={fd.text} onChange={(text) => set({ text })} hint={t("The phrase visitors see.")} refused={refused} />
        <TextField form={form} path={f("fields.language")} label={t("Language field")} placeholder="lang" value={fd.language} onChange={(language) => set({ language })} refused={refused} />
        <TextField
          form={form}
          path={f("language")}
          label={t("Language of items without one")}
          maxLength={3}
          value={fd.fallback}
          onChange={(fallback) => set({ fallback })}
          hint={t("Empty: the installation's language.")}
          refused={refused}
        />
        <TextField form={form} path={f("fields.rank")} label={t("Rank field")} placeholder="data.rank" value={fd.rank} onChange={(rank) => set({ rank })} hint={t("Lower first. Empty: the order of the list.")} refused={refused} />
        <TextField form={form} path={f("fields.url")} label={t("Page field (optional)")} placeholder="data.target.url" value={fd.url} onChange={(url) => set({ url })} hint={t("The page people chose for it.")} refused={refused} />
        <TextField form={form} path={f("fields.id")} label={t("ID field (optional)")} placeholder="id" value={fd.id} onChange={(id) => set({ id })} refused={refused} />
        <TextField
          form={form}
          path={f("pagination.nextPath")}
          label={t("Next page URL in the response")}
          placeholder="next"
          value={fd.nextPath}
          onChange={(nextPath) => set({ nextPath })}
          hint={t("Empty: one request.")}
          refused={refused}
        />
      </div>
      <div>
        <Button type="button" variant="outline" disabled={test.isPending || !currentUrl.trim()} onClick={() => test.mutate()}>
          {test.isPending ? <Spinner aria-hidden="true" /> : null}
          {t("Test")}
        </Button>
      </div>
      <div aria-live="polite" className="flex flex-col gap-2">
        {test.isPending ? <p className="text-sm text-muted-foreground">{t("Reading the feed…")}</p> : null}
        {test.isError ? <TestError error={test.error} /> : null}
        {test.isSuccess ? (
          <>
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
          </>
        ) : null}
      </div>
    </FieldSet>
  );
}
