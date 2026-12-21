/**
 * One channel (views/channels.js connectionForm): its state with the switch, a check and a test message; its
 * connection, drawn from the adapter's fields, with the address to paste at the provider; how its answers read; and
 * its readiness check. Read as saved now when it opens. A save sends the widget's revision as read: when someone else
 * saved the channel meanwhile nothing is written over, what was typed stays, and «Reload and keep my changes» puts it
 * back on the version saved since. A check or a test tries what the form shows; only Save keeps it.
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Assistant, ChannelActionResult, ChannelAdapterInfo, ChannelConnection, Widget } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Info } from "lucide-react";
import { formats } from "../../format";
import { ReadinessList, useReadiness } from "../../readiness/ReadinessList";
import { api, ApiError } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { changedMeanwhile, ErrorNotice, errorWords, LoadError, TechnicalDetails } from "../../shell/ErrorNotice";
import { useUnsavedGuard } from "../../shell/unsaved";
import { dateTime } from "../../words";
import { CheckField, FORM_STACK } from "../../shell/form";
import { fieldId, focusRefused, refusedOf, SelectField, TextField, type Refused } from "../../shell/formFields";
import { ChannelFields, FORM } from "./ChannelFields";
import {
  changed,
  channelFormOf,
  connectionBody,
  keepMyChanges,
  noSecrets,
  revisionOf,
  settingsOf,
  triedUnsaved,
  typedValues,
  widgetPatch,
  type ChannelForm,
} from "./channelForm";
import { actionWhy, adapterName, adapterNote, adapterTitle, channelState, fieldText, lastErrorText, providerName, recipientExample } from "./channelWords";
import { NOT_SIGN_IN, Readout } from "./parts";
import { SwitchOffDialog, switchOn } from "./switching";

/** Where the dialog opens: at the first field still to fill in, at its readiness check, or at its top. */
export type OpenAt = "fields" | "readiness" | null;

/** The longest daily token budget the API takes. */
const MAX_TOKEN_BUDGET = 2_147_483_647;

const widgetPath = (id: string, rest = "") => `/v1/admin/widgets/${encodeURIComponent(id)}${rest}`;

interface Saved {
  widget: Widget;
  connection: ChannelConnection | null;
}

/** The channel as saved now, and its connection (null before it is connected). */
async function readChannel(id: string, signal?: AbortSignal): Promise<Saved> {
  const [widget, connection] = await Promise.all([
    api<Widget>(widgetPath(id), { signal }),
    api<ChannelConnection>(widgetPath(id, "/channel"), { signal }).catch((err: unknown) => {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }),
  ]);
  return { widget, connection };
}

/** What a switch, a check or a test answered, said where the person is. */
type Outcome = { kind: "check" | "test" | "switch"; result: ChannelActionResult; unsaved: boolean } | { kind: "working" } | null;

export function ChannelDialog({
  widgetId,
  name,
  adapters,
  at,
  onClose,
  onCloseAutoFocus,
}: {
  widgetId: string;
  name: string;
  adapters: ChannelAdapterInfo[];
  at: OpenAt;
  onClose: () => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const { t, plural, lang } = useI18n();
  const words = { t, plural, lang };
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const write = can("config:write");
  const loaded = useQuery({ queryKey: key("channel", widgetId), queryFn: ({ signal }) => readChannel(widgetId, signal), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  const assistants = useQuery({ queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }) });

  const [saved, setSaved] = React.useState<Saved | null>(null);
  const [opened, setOpened] = React.useState<ChannelForm | null>(null);
  const [form, setForm] = React.useState<ChannelForm | null>(null);
  const [revision, setRevision] = React.useState<number | undefined>(undefined);
  /** Goes up with each save: values the server made are hidden again (a save may make them anew). */
  const [savedAt, setSavedAt] = React.useState(0);
  const [busy, setBusy] = React.useState<"save" | "switch" | "action" | "reload" | null>(null);
  const [refusal, setRefusal] = React.useState<unknown>(null);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const [reloaded, setReloaded] = React.useState(false);
  /** Saved, but the provider did not take the new settings while the channel is on. */
  const [notTaken, setNotTaken] = React.useState<ChannelActionResult | null>(null);
  const [outcome, setOutcome] = React.useState<Outcome>(null);
  /** Fields still empty when switching on, marked where they are. */
  const [toFill, setToFill] = React.useState<string[]>([]);
  const [askOff, setAskOff] = React.useState(false);
  const [testTo, setTestTo] = React.useState("");
  /** The test message's recipient, shown when asked (Stripe's «Send test webhook» is a button, not a second fold). */
  const [testOpen, setTestOpen] = React.useState(false);
  const content = React.useRef<HTMLDivElement>(null);

  const adapterOf = (id: string | undefined) => adapters.find((a) => a.id === id) ?? null;
  const adapter = adapterOf(saved?.connection?.provider ?? form?.provider) ?? adapters[0] ?? null;

  // Read once: from then on the form is this person's, and what the server says after each action updates the rest.
  React.useEffect(() => {
    if (!loaded.data || saved) return;
    const a = adapterOf(loaded.data.connection?.provider) ?? adapters[0];
    if (!a) return;
    const f = channelFormOf(loaded.data.widget, loaded.data.connection, a);
    setSaved(loaded.data);
    setOpened(f);
    setForm(f);
    setRevision(revisionOf(loaded.data.widget));
  }, [loaded.data]);

  const dirty = Boolean(form && opened && changed(opened, form));
  const guard = useUnsavedGuard(dirty);
  const close = () => (busy ? undefined : guard.leave(onClose));

  const refreshLists = () => Promise.all([queryClient.invalidateQueries({ queryKey: key("channels") }), queryClient.invalidateQueries({ queryKey: key("readiness") })]);
  /** The channel as saved now, after an action: its state and connection; the form keeps what was typed. */
  const refresh = async () => {
    const now = await readChannel(widgetId);
    setSaved(now);
    void refreshLists();
    return now;
  };

  const words_ = refusal ? errorWords({ t, lang }, refusal, labels) : null;
  const refused: Refused = React.useMemo(() => {
    const marks = new Map(refusedOf(words_));
    for (const n of toFill) {
      const f = adapter?.fields.find((x) => x.name === n);
      const path = f?.kind === "secret" ? `secrets.${n}` : `settings.${n}`;
      if (!marks.has(path)) marks.set(path, t("Required to switch the channel on."));
    }
    return marks;
  }, [refusal, labels, toFill, adapter, t]);

  // A refused save: the first refused value takes the focus and reads its sentence.
  React.useEffect(() => {
    if (refusal) focusRefused(content.current, FORM, refused);
  }, [refusal]);

  /** Focuses a field of the form by its path, opening the advanced settings when it is folded there. */
  const focusField = (path: string) => {
    const el = document.getElementById(fieldId(FORM, path));
    const fold = el?.closest("details");
    if (fold && !fold.open) fold.open = true;
    el?.focus();
    el?.scrollIntoView({ block: "center" });
  };

  // Opened at its fields to fill in, or at its readiness check.
  const placed = React.useRef(false);
  React.useEffect(() => {
    if (!saved || !form || placed.current) return;
    placed.current = true;
    const missing = saved.connection?.missing ?? [];
    if (at === "fields" && missing.length) {
      setToFill(missing);
      const first = adapter?.fields.find((f) => missing.includes(f.name));
      if (first) setTimeout(() => focusField(first.kind === "secret" ? `secrets.${first.name}` : `settings.${first.name}`), 0);
    } else if (at === "readiness") {
      setTimeout(() => {
        const heading = document.getElementById(`${FORM}-readiness`);
        heading?.focus({ preventScroll: true });
        heading?.scrollIntoView({ block: "start" });
      }, 0);
    }
  }, [saved, form]);

  /** The names of the form's values, for the sentences about refused ones. */
  const labelsNow = (): Record<string, string> => {
    const out: Record<string, string> = {
      assistantId: t("Assistant"),
      "theme.privacyUrl": t("Privacy notice"),
      dailyTokenBudget: t("Daily token budget"),
      provider: t("Channel"),
    };
    for (const f of adapter?.fields ?? []) {
      const [label] = fieldText(t, f);
      out[`settings.${f.name}`] = label;
      out[`secrets.${f.name}`] = label;
    }
    return out;
  };

  /**
   * Saves the form: the widget first, with the revision read (a save over someone else's is refused, 409 `changed`),
   * then the connection. Throws what the server refused; the form keeps what was typed.
   */
  const save = async (): Promise<ChannelConnection> => {
    if (!saved || !form || !adapter) throw new Error("not loaded");
    const sent = form;
    const widget = await api<Widget>(widgetPath(widgetId), { method: "PATCH", body: widgetPatch(sent, saved.widget, revision) });
    setRevision(revisionOf(widget));
    setSaved((s) => (s ? { ...s, widget } : s));
    const connection = await api<ChannelConnection>(widgetPath(widgetId, "/channel"), { method: "PUT", body: connectionBody(sent, adapter) });
    const fresh = channelFormOf(widget, connection, adapter);
    setSaved({ widget, connection });
    setOpened(fresh);
    // What was typed while the save was on its way stays typed.
    setForm((now) => (now === sent ? fresh : keepMyChanges(sent, now ?? sent, fresh)));
    setSavedAt((n) => n + 1);
    setToFill([]);
    void refreshLists();
    return connection;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !write) return;
    setBusy("save");
    setRefusal(null);
    setReloaded(false);
    setNotTaken(null);
    setLabels(labelsNow());
    try {
      const connection = await save();
      // On, and the provider did not take the new settings: said here, the dialog stays open.
      if (connection.register && !connection.register.ok) {
        setNotTaken(connection.register);
        return;
      }
      guard.allowNextMove();
      onClose();
    } catch (err) {
      setRefusal(err);
    } finally {
      setBusy(null);
    }
  };

  // Someone else saved this channel meanwhile: read it again and put this person's changes back on it.
  const reload = async () => {
    if (!opened || !form) return;
    setBusy("reload");
    try {
      const now = await readChannel(widgetId);
      const a = adapterOf(now.connection?.provider) ?? adapter;
      if (!a) return;
      const fresh = channelFormOf(now.widget, now.connection, a);
      setForm(keepMyChanges(opened, form, fresh));
      setOpened(fresh);
      setSaved(now);
      setRevision(revisionOf(now.widget));
      setRefusal(null);
      setReloaded(true);
    } catch (err) {
      setRefusal(err);
    } finally {
      setBusy(null);
    }
  };

  /** Switching on: what the form shows is saved first; fields still empty are marked and the first takes the focus. */
  const on = async () => {
    if (busy || !saved || !adapter) return;
    setBusy("switch");
    setRefusal(null);
    setOutcome(null);
    setNotTaken(null);
    setLabels(labelsNow());
    try {
      const connection = dirty || !saved.connection ? await save() : saved.connection;
      if (connection.missing.length) {
        setToFill(connection.missing);
        const first = adapter.fields.find((f) => connection.missing.includes(f.name));
        if (first) setTimeout(() => focusField(first.kind === "secret" ? `secrets.${first.name}` : `settings.${first.name}`), 0);
        return;
      }
      const refusedBy = await switchOn(widgetId, adapter);
      if (refusedBy) setOutcome({ kind: "switch", result: refusedBy, unsaved: false });
      await refresh();
    } catch (err) {
      setRefusal(err);
    } finally {
      setBusy(null);
    }
  };

  /** A check or a test: what the form shows is tried as it is; only Save keeps it (a wrong token never replaces a working one). */
  const tryAction = async (kind: "check" | "test") => {
    if (busy || !form || !opened || !adapter) return;
    setBusy("action");
    setRefusal(null);
    setOutcome({ kind: "working" });
    try {
      const body = kind === "test" ? { ...typedValues(form, adapter), to: testTo.trim() || "-" } : typedValues(form, adapter);
      const result = await api<ChannelActionResult>(widgetPath(widgetId, `/channel/${kind}`), { method: "POST", body });
      setOutcome({ kind, result, unsaved: triedUnsaved(form, opened, adapter) });
      void refresh().catch(() => undefined);
    } catch (err) {
      setOutcome(null);
      setRefusal(err);
    } finally {
      setBusy(null);
    }
  };

  const setSetting = (n: string, v: string | boolean) => setForm((f) => (f ? { ...f, settings: { ...f.settings, [n]: v } } : f));
  const setSecret = (n: string, v: string) => setForm((f) => (f ? { ...f, secrets: { ...f.secrets, [n]: v } } : f));
  const set = (patch: Partial<ChannelForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const chooseProvider = (id: string) => {
    const a = adapterOf(id);
    if (a) set({ provider: a.id, settings: settingsOf(a, null), secrets: noSecrets(a) });
  };

  const connection = saved?.connection ?? null;
  const state = saved && adapter ? channelState(words, saved.widget, connection, adapter) : null;
  const title = write ? t("Edit {0}", name) : name;
  // Everything the form needs, once read.
  const view = saved && form && adapter && assistants.data ? { form, adapter, assistantList: assistants.data } : null;
  /** After a switch-off, the switch (now «Switch on») takes the focus back. */
  const backToSwitch = (e: Event) => {
    e.preventDefault();
    content.current?.querySelector<HTMLElement>("[data-channel-switch]")?.focus();
  };

  return (
    <>
      <Dialog open onOpenChange={(o) => o || close()}>
        <DialogContent
          onCloseAutoFocus={onCloseAutoFocus}
          // The dialog itself takes the focus: its title and the state are read first, and Enter switches nothing on.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement | null)?.focus();
          }}
          className="sm:max-w-3xl"
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {!saved
                ? t("Loading…")
                : connection
                  ? [providerName(t, connection.provider), connection.settings.botUsername ? `@${String(connection.settings.botUsername)}` : null].filter(Boolean).join(" · ")
                  : t("Not connected yet.")}
            </DialogDescription>
          </DialogHeader>
          {loaded.isError ? (
            <LoadError title={t("The channel could not be loaded")} error={loaded.error} retry={() => void loaded.refetch()} />
          ) : !view ? (
            <div className="flex flex-col gap-3" role="status" aria-label={t("Loading")}>
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : (
            <div ref={content} className="flex flex-col gap-6">
              {/* State: what it is now, the switch, and what a check or a test answered. */}
              {connection && state ? (
                <section aria-labelledby={`${FORM}-state`} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
                  <h3 id={`${FORM}-state`} className="font-heading text-base font-semibold text-heading">
                    {t("State")}
                  </h3>
                  <div className="flex flex-wrap items-center gap-3">
                    <Badge variant={state.tone}>
                      <BadgeDot />
                      {state.badge}
                    </Badge>
                    {write ? (
                      connection.enabled ? (
                        <Button type="button" variant="outline" size="sm" data-channel-switch disabled={busy !== null} onClick={() => setAskOff(true)}>
                          {t("Switch off")}
                        </Button>
                      ) : (
                        <Button type="button" size="sm" data-channel-switch disabled={busy !== null} onClick={() => void on()}>
                          {busy === "switch" ? <Spinner aria-hidden="true" /> : null}
                          {t("Switch on")}
                        </Button>
                      )
                    ) : null}
                  </div>
                  <p className="text-sm" role="status">
                    {state.line}
                  </p>
                  <Activity connection={connection} adapter={view.adapter} />
                  {write ? (
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-wrap items-end gap-3">
                        <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void tryAction("check")}>
                          {t("Test connection")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-expanded={testOpen}
                          aria-controls={`${FORM}-test`}
                          onClick={() => {
                            setTestOpen(!testOpen);
                            if (!testOpen) requestAnimationFrame(() => document.getElementById(fieldId(FORM, "testTo"))?.focus());
                          }}
                        >
                          {t("Send a test message")}
                        </Button>
                      </div>
                      <form
                        id={`${FORM}-test`}
                        hidden={!testOpen}
                        className="flex flex-wrap items-end gap-3"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void tryAction("test");
                        }}
                      >
                        <TextField
                          form={FORM}
                          path="testTo"
                          className="min-w-56 grow basis-64"
                          label={t("Recipient")}
                          {...NOT_SIGN_IN}
                          maxLength={64}
                          dir="ltr"
                          required
                          placeholder={recipientExample(t, view.adapter.id)}
                          value={testTo}
                          onChange={setTestTo}
                          hint={t("A phone number in international format (WhatsApp), or a chat id (Telegram). WhatsApp delivers it only if the person wrote in the last 24 hours.")}
                        />
                        <Button type="submit" variant="outline" disabled={busy !== null}>
                          {t("Send")}
                        </Button>
                      </form>
                    </div>
                  ) : null}
                  <div aria-live="polite" className="empty:hidden">
                    <OutcomeLine outcome={outcome} adapter={view.adapter} />
                  </div>
                </section>
              ) : null}

              <form id="channel-form" className={FORM_STACK} onSubmit={(e) => void submit(e)}>
                <section aria-labelledby={`${FORM}-connection`} className={FORM_STACK}>
                  <div className="flex flex-col gap-1">
                    <h3 id={`${FORM}-connection`} className="font-heading text-base font-semibold text-heading">
                      {t("Connection")}
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {t("Format: {0}.", adapterTitle(t, view.adapter))}{" "}
                      <a href={view.adapter.docsUrl} target="_blank" rel="noopener" className="text-primary underline underline-offset-4">
                        {t("Provider documentation")}
                        <span className="sr-only"> {t("(opens in a new tab)")}</span>
                      </a>
                    </p>
                  </div>
                  {connection ? null : (
                    <SelectField
                      form={FORM}
                      path="provider"
                      label={t("Channel")}
                      hint={adapterNote(t, view.adapter)}
                      value={view.form.provider}
                      onChange={chooseProvider}
                      options={adapters.map((a) => [a.id, adapterName(t, a)] as const)}
                      disabled={!write}
                      refused={refused}
                    />
                  )}
                  {connection ? (
                    <Readout
                      label={t("Address to paste at the provider")}
                      value={connection.webhookUrl}
                      hint={view.adapter.capabilities.register ? t("Set at the provider when you switch the channel on.") : t("The provider sends the messages here. It must be this server's public https address.")}
                      copy={write}
                    />
                  ) : null}
                  <ChannelFields adapter={view.adapter} saved={connection} form={view.form} setSetting={setSetting} setSecret={setSecret} write={write} refused={refused} savedAt={savedAt} />
                </section>

                <section aria-labelledby={`${FORM}-answers`} className={FORM_STACK}>
                  <h3 id={`${FORM}-answers`} className="font-heading text-base font-semibold text-heading">
                    {t("Answers")}
                  </h3>
                  <SelectField
                    form={FORM}
                    path="assistantId"
                    label={t("Assistant")}
                    value={view.form.assistantId}
                    onChange={(assistantId) => set({ assistantId })}
                    options={view.assistantList.map((a) => [a.id, a.name] as const)}
                    disabled={!write}
                    refused={refused}
                  />
                  <TextField
                    form={FORM}
                    path="theme.privacyUrl"
                    label={t("Privacy notice (optional)")}
                    type="url"
                    inputMode="url"
                    dir="ltr"
                    maxLength={2048}
                    placeholder={t("e.g. {0}", "https://www.example.org/privacy")}
                    readOnly={!write}
                    value={view.form.privacyUrl}
                    onChange={(privacyUrl) => set({ privacyUrl })}
                    hint={t("Linked under the AI notice that opens every conversation.")}
                    refused={refused}
                  />
                  <CheckField
                    id={fieldId(FORM, "theme.privacyAck")}
                    label={t("Ask to confirm the privacy notice before the first question")}
                    hint={t("As on the website: questions wait until the person picks the confirmation.")}
                    checked={view.form.privacyAck}
                    onChange={(privacyAck) => set({ privacyAck })}
                    disabled={!write}
                  />
                  <CheckField id={fieldId(FORM, "features.sources")} label={t("Show sources")} checked={view.form.sources} onChange={(sources) => set({ sources })} disabled={!write} />
                  <CheckField
                    id={fieldId(FORM, "features.contactForm")}
                    label={t("Let people leave their request to the team")}
                    hint={t("Outside operator hours, or when nobody joined in time: the team replies in this chat.")}
                    checked={view.form.contactForm}
                    onChange={(contactForm) => set({ contactForm })}
                    disabled={!write}
                  />
                  <TextField
                    form={FORM}
                    path="dailyTokenBudget"
                    narrow
                    label={t("Daily token budget (optional)")}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={MAX_TOKEN_BUDGET}
                    step={1}
                    placeholder={t("installation default")}
                    readOnly={!write}
                    value={view.form.budget}
                    onChange={(budget) => set({ budget })}
                    hint={t("Past it, answers are passages of the sources, as on the website.")}
                    refused={refused}
                  />
                </section>
              </form>

              <Notices refusal={refusal} labels={labels} reloaded={reloaded} notTaken={notTaken} adapter={view.adapter} reload={() => void reload()} reloading={busy === "reload"} />

              <ChannelReadiness widgetId={widgetId} />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              {write ? t("Cancel") : t("Close")}
            </Button>
            {write && view ? (
              <Button type="submit" form="channel-form" disabled={busy !== null}>
                {busy === "save" ? <Spinner aria-hidden="true" /> : null}
                {t("Save")}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
      {askOff ? <SwitchOffDialog widgetId={widgetId} name={name} onClose={() => setAskOff(false)} onDone={async () => void (await refresh())} onCloseAutoFocus={backToSwitch} /> : null}
    </>
  );
}

/** What the channel sent, and its last error, in words; `empty` when there is nothing to say. */
export function Activity({ connection: c, adapter, empty = null }: { connection: ChannelConnection; adapter: ChannelAdapterInfo | null; empty?: React.ReactNode }) {
  const { t, plural, lang } = useI18n();
  const f = formats(lang);
  const s = c.status;
  const error = lastErrorText({ t, plural, lang }, c, adapter);
  if (!s.lastOutAt && !s.sentThisMonth && !s.kept && !s.failed && !error) return empty;
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {s.lastOutAt ? <li>{t("Last message sent: {0}", dateTime(lang, s.lastOutAt))}</li> : null}
      {s.sentThisMonth ? <li>{t("Sent this month: {0}", f.num(s.sentThisMonth))}</li> : null}
      {s.kept ? <li className="text-warning">{t("Waiting for the person to write again: {0}", f.num(s.kept))}</li> : null}
      {s.failed ? <li className="text-destructive">{t("Texts not delivered: {0}", f.num(s.failed))}</li> : null}
      {error ? (
        <li className="text-destructive">
          {error}
          <TechnicalDetails text={s.lastError} />
        </li>
      ) : null}
    </ul>
  );
}

/** What a check, a test or a refused switch-on answered. */
function OutcomeLine({ outcome, adapter }: { outcome: Outcome; adapter: ChannelAdapterInfo | null }) {
  const { t } = useI18n();
  if (!outcome) return null;
  if (outcome.kind === "working") return <p className="text-sm text-muted-foreground">{t("Working…")}</p>;
  const { result: r, kind } = outcome;
  const tried = outcome.unsaved ? <p className="text-sm text-muted-foreground">{t("Tried with the values typed here; the saved connection is unchanged until you save.")}</p> : null;
  if (r.ok)
    return (
      <div className="flex flex-col items-start gap-1">
        <Badge variant="success">
          <BadgeDot />
          {(kind === "test" ? t("Sent") : t("Reachable")) + (r.detail ? ` (${r.detail})` : "")}
        </Badge>
        {tried}
      </div>
    );
  return (
    <Alert variant="destructive">
      <AlertDescription>
        <p>{kind === "switch" ? `${t("Not switched on.")} ${actionWhy(t, r, adapter)}` : actionWhy(t, r, adapter)}</p>
        <TechnicalDetails text={r.detail} />
        {tried}
      </AlertDescription>
    </Alert>
  );
}

/** A refused save (with «Reload and keep my changes» when someone else saved meanwhile), and what a reload or a save said. */
function Notices({
  refusal,
  labels,
  reloaded,
  notTaken,
  adapter,
  reload,
  reloading,
}: {
  refusal: unknown;
  labels: Record<string, string>;
  reloaded: boolean;
  notTaken: ChannelActionResult | null;
  adapter: ChannelAdapterInfo | null;
  reload: () => void;
  reloading: boolean;
}) {
  const { t } = useI18n();
  return (
    <div aria-live="polite" className="flex flex-col gap-3 empty:hidden">
      {reloaded ? (
        <Alert>
          <Info />
          <AlertDescription>{t("Reloaded as saved by the other person, with your changes kept. Check them, then save.")}</AlertDescription>
        </Alert>
      ) : null}
      {notTaken ? (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{`${t("Saved, but the provider did not accept the new settings: its messages may not arrive.")} ${actionWhy(t, notTaken, adapter)}`}</p>
            <TechnicalDetails text={notTaken.detail} />
          </AlertDescription>
        </Alert>
      ) : null}
      {refusal ? (
        changedMeanwhile(refusal) ? (
          <div className="flex flex-col items-start gap-2">
            <ErrorNotice error={refusal} />
            <Button type="button" variant="outline" disabled={reloading} onClick={reload}>
              {reloading ? <Spinner aria-hidden="true" /> : null}
              {t("Reload and keep my changes")}
            </Button>
          </div>
        ) : (
          <ErrorNotice error={refusal} labels={labels} />
        )
      ) : null}
    </div>
  );
}

/** The channel's readiness check, under its form. */
function ChannelReadiness({ widgetId }: { widgetId: string }) {
  const { t } = useI18n();
  const readiness = useReadiness(widgetId);
  return (
    <section aria-labelledby={`${FORM}-readiness`} className="flex flex-col gap-3">
      <h3 id={`${FORM}-readiness`} tabIndex={-1} className="font-heading text-base font-semibold text-heading outline-none">
        {t("Readiness check")}
      </h3>
      {readiness.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : readiness.isError ? (
        <LoadError title={t("The readiness check could not be loaded")} error={readiness.error} retry={() => void readiness.refetch()} />
      ) : (
        <ReadinessList readiness={readiness.data} />
      )}
    </section>
  );
}
