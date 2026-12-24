/**
 * A widget's readiness check (as the classic console's lib/readiness.js): a line that says whether it is ready, then
 * each item with its state, what was found, who confirmed it, and its actions: open the page where it is fixed,
 * confirm it by hand (with a note), withdraw a confirmation. Used on the Overview (widgets not ready), and later on
 * Widgets (Embed) and after a save.
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReadinessItem, WidgetReadiness } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Textarea } from "@m-ai-a/ui/components/textarea";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { Info } from "lucide-react";
import { intoView } from "../inView";
import { useInstallation } from "../languages/installation";
import { PageLink, useSupport } from "../links";
import { api, ApiError } from "../session/api";
import { useQueryKey, useSession } from "../session/session";
import { ErrorNotice, TechnicalDetails } from "../shell/ErrorNotice";
import { FORM_STACK, FormField } from "../shell/form";
import { useUnsavedGuard } from "../shell/unsaved";
import { LongText } from "../shell/LongText";
import { dateTime, sentences } from "../words";
import { withZone } from "../zone";
import { confirmText, confirmTitle } from "./confirmText";
import { checkTitle, describeItem, FIX_PAGES, LEFT_TO_PUBLISH, technicalOf } from "./readinessText";

/** The readiness of every widget the person may see, or of one assistant's, in the viewer's time zone. */
export function useReadinessList(enabled = true) {
  const key = useQueryKey();
  return useQuery({
    queryKey: key("readiness"),
    queryFn: ({ signal }) => withZone((tz) => api<{ items: WidgetReadiness[] }>(`/v1/admin/readiness?tz=${encodeURIComponent(tz)}`, { signal })).then((r) => r.items),
    enabled,
  });
}

/** One widget's readiness. */
export function useReadiness(widgetId: string) {
  const key = useQueryKey();
  return useQuery({
    queryKey: key("readiness", widgetId),
    queryFn: ({ signal }) => withZone((tz) => api<WidgetReadiness>(`/v1/admin/widgets/${encodeURIComponent(widgetId)}/readiness?tz=${encodeURIComponent(tz)}`, { signal })),
  });
}

/** After a confirmation or a withdrawal: every readiness answer is read again (lists and single widgets), and what Getting started says of a site. */
function useRefreshReadiness() {
  const client = useQueryClient();
  const key = useQueryKey();
  return () => Promise.all(["readiness", "setup"].map((what) => client.invalidateQueries({ queryKey: key(what) })));
}

type Tone = "success" | "attention" | "warning" | "neutral";
const STATE: Record<string, [Tone, string]> = {
  ok: ["success", msg("Done")],
  confirmed: ["success", msg("Confirmed")],
  blocking: ["attention", msg("To do")],
  advice: ["warning", msg("Advice")],
  later: ["neutral", msg("For later")],
};

/** The list of one widget's items, with its summary line. */
export function ReadinessList({ readiness: r }: { readiness: WidgetReadiness }) {
  const { t, plural } = useI18n();
  const advice = r.open.advice ? t("Advice to consider: {0}.", r.open.advice) : null;
  // What nothing waits for (ReadinessItem.later): under its own words after the list, never among the things to do.
  const later = r.items.filter((item) => item.later);
  const laterId = React.useId();
  return (
    <section aria-label={t("Readiness check")} className="flex flex-col gap-3">
      <p className={r.ready ? "text-sm text-success" : "text-sm text-attention"}>
        <strong className="font-semibold">
          {r.ready ? t("Ready: nothing blocking is open.") : plural(r.open.blocking, ...LEFT_TO_PUBLISH)}
        </strong>
        {advice ? <span className="text-muted-foreground"> {advice}</span> : null}
      </p>
      {/* From the phone's width up, the states are one column, in both lists: every title starts at the same place. */}
      <div className="flex flex-col gap-y-3 sm:grid sm:grid-cols-[auto_1fr]">
        <ul className="flex flex-col divide-y rounded-lg border bg-card sm:col-span-2 sm:grid sm:grid-cols-subgrid">
          {r.items.map((item) => (item.later ? null : <ReadinessRow key={item.id} widgetId={r.widgetId} item={item} />))}
        </ul>
        {later.length ? (
          <div role="group" aria-labelledby={laterId} className="mt-1 flex flex-col gap-y-1 sm:col-span-2 sm:grid sm:grid-cols-subgrid">
            <p id={laterId} className="sm:col-span-2">
              {/* One step smaller than a widget's name: in the overview's dialog the group stands between two of them. */}
              <strong className="text-sm font-semibold text-heading">{t("When you sign the contract")}</strong>
            </p>
            <p className="text-sm text-muted-foreground sm:col-span-2">{t("For the contract's documents: the chat works without it.")}</p>
            <ul className="mt-1 flex flex-col divide-y rounded-lg border bg-card sm:col-span-2 sm:grid sm:grid-cols-subgrid">
              {later.map((item) => (
                <ReadinessRow key={item.id} widgetId={r.widgetId} item={item} />
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ReadinessRow({ widgetId, item }: { widgetId: string; item: ReadinessItem }) {
  const { t, plural, lang } = useI18n();
  const { can } = useSession();
  const installation = useInstallation().data;
  const refresh = useRefreshReadiness();
  const [tone, label] = STATE[item.state === "todo" ? (item.later ? "later" : item.severity) : item.state] ?? ["warning", item.state];
  const c = item.confirmation;
  // A confirmation is the customer's own word: the provider's support access gives, renews and withdraws none.
  const support = useSupport();
  const canWrite = can("config:write") && !support;
  const [confirming, setConfirming] = React.useState(false);
  const [withdrawing, setWithdrawing] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const [moved, setMoved] = React.useState(false);
  const page = item.fix?.page;
  // What to note is said while it is asked, here and in the dialog, not under a confirmation.
  const found = item.id === "privacy_review" && item.state === "confirmed" ? "" : describeItem({ t, plural, lang }, installation, item);

  const withdraw = async () => {
    setWithdrawing(true);
    setFailed(null);
    setMoved(false);
    try {
      // The confirmation shown: one given since is kept (409), and the list is shown as it is now.
      await api(`/v1/admin/widgets/${encodeURIComponent(widgetId)}/readiness/withdraw`, { method: "POST", body: { check: item.id, revision: item.revision } });
    } catch (err) {
      // Withdrawn already (404): as wanted. Changed meanwhile (409): the list read again shows how it is now.
      if (err instanceof ApiError && err.status === 409) setMoved(true);
      else if (!(err instanceof ApiError && err.status === 404)) setFailed(err);
    } finally {
      setWithdrawing(false);
      await refresh();
    }
  };

  return (
    <li className="flex flex-col gap-2 p-4 sm:col-span-2 sm:px-4.5 sm:grid sm:grid-cols-subgrid sm:items-start sm:gap-x-4" data-check={item.id}>
      <Badge variant={tone} className="shrink-0 self-start sm:justify-self-start">
        <BadgeDot />
        {t(label)}
      </Badge>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p>
          <strong className="font-semibold text-heading">{checkTitle(t, item.id)}</strong>
          {/* Kept on one line: the dot never ends a line on its own. */}
          {item.manual ? <span className="text-sm whitespace-nowrap text-muted-foreground"> · {t("decided by a person")}</span> : null}
        </p>
        {/* A long web address or name in these lines wraps: on a phone it was cut at the card's edge. */}
        {found ? (
          <p className="text-sm wrap-anywhere" dir="auto">
            <LongText>{found}</LongText>
          </p>
        ) : null}
        <TechnicalDetails text={technicalOf(item)} />
        {c && item.state === "confirmed" ? (
          <p className="text-sm wrap-anywhere text-muted-foreground" dir="auto">
            {sentences(lang, t("Confirmed by {0} on {1}.", c.by ?? "—", dateTime(lang, c.at)), c.outdated ? t("Something in the chat has changed since.") : null, c.scope === "tenant" ? t("Applies to every widget.") : null)}
          </p>
        ) : null}
        {/* The person's own words, apart from the console's. */}
        {c?.note && item.state === "confirmed" ? (
          <p className="text-sm wrap-anywhere text-muted-foreground" dir="auto">
            {t("Note: {0}", c.note)}
          </p>
        ) : null}
        {c?.outdated && item.state === "todo" ? (
          <p className="text-sm wrap-anywhere text-attention" dir="auto">
            {t("Confirmed by {0} on {1}, but what it covered has changed since: confirm it again.", c.by ?? "—", dateTime(lang, c.at))}
          </p>
        ) : null}
        {failed ? (
          <div ref={intoView}>
            <ErrorNotice error={failed} />
          </div>
        ) : null}
        {moved ? (
          <p ref={intoView} className="text-sm text-attention" role="status">
            {t("This item changed meanwhile: it is shown as it is now.")}
          </p>
        ) : null}
        {/* On a phone the actions stack at one width (they stacked at their words' widths); beside each other above. */}
        <div className="flex flex-col gap-2 empty:hidden sm:flex-row sm:flex-wrap">
          {item.state === "todo" && page ? (
            <Button variant="outline" size="sm" asChild>
              <PageLink pageId={page} open={item.fix.id}>
                {t("Open {0}", FIX_PAGES[page] ? t(FIX_PAGES[page]) : page)}
              </PageLink>
            </Button>
          ) : null}
          {canWrite && item.state === "todo" && (item.manual || item.confirmable) ? (
            <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
              {item.manual ? t("Confirm…") : t("Confirm as intended…")}
            </Button>
          ) : null}
          {/* Confirmed, and what it covered has changed since (one for later stays confirmed): given again in place, with its note. */}
          {canWrite && c?.outdated && item.state === "confirmed" && item.fingerprint ? (
            <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
              {t("Update the confirmation…")}
            </Button>
          ) : null}
          {canWrite && c && item.state === "confirmed" ? (
            <Button variant="outline" size="sm" onClick={() => void withdraw()} disabled={withdrawing}>
              {withdrawing ? <Spinner /> : null}
              {t("Withdraw")}
            </Button>
          ) : null}
        </div>
      </div>
      {confirming ? <ConfirmDialog widgetId={widgetId} item={item} onClose={() => setConfirming(false)} /> : null}
    </li>
  );
}

/** Asks for an optional note, then confirms the item as shown. */
function ConfirmDialog({ widgetId, item, onClose }: { widgetId: string; item: ReadinessItem; onClose: () => void }) {
  const { t, plural, lang } = useI18n();
  const installation = useInstallation().data;
  const refresh = useRefreshReadiness();
  const id = React.useId();
  // The saved note the dialog starts from: `item` follows the list, which is read again while this is open.
  const [saved] = React.useState(item.confirmation?.note ?? "");
  const [note, setNote] = React.useState(saved);
  // What the person reads: the confirmation covers this (its fingerprint), never what was saved meanwhile.
  const [shown, setShown] = React.useState(item);
  const [changed, setChanged] = React.useState(false);
  // Someone else's note since this opened: confirming replaces it, so it is read first.
  const theirs = shown.confirmation?.note && shown.confirmation.note !== saved ? shown.confirmation : null;
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const guard = useUnsavedGuard(note !== saved);
  // While the confirmation is on its way, the dialog stays: it would be recorded all the same.
  const close = () => (busy ? undefined : guard.leave(onClose));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await api(`/v1/admin/widgets/${encodeURIComponent(widgetId)}/readiness/confirm`, {
        method: "POST",
        body: { check: shown.id, note: note.trim() || null, fingerprint: shown.fingerprint, revision: shown.revision },
      });
      await refresh();
      onClose();
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 409 && err.reason === "changed")) {
        // Not open any more (someone confirmed it, or it is done): said, and the list behind is read again.
        if (err instanceof ApiError && err.status === 409) void refresh();
        setFailed(err);
        return;
      }
      // Changed meanwhile: shown again as it is now, to read before confirming; the note stays.
      const now = await withZone((tz) => api<WidgetReadiness>(`/v1/admin/widgets/${encodeURIComponent(widgetId)}/readiness?tz=${encodeURIComponent(tz)}`))
        .then((r) => r.items.find((i) => i.id === shown.id) ?? null)
        .catch(() => null);
      void refresh();
      if (!now?.fingerprint) {
        setFailed(err);
        return;
      }
      setShown(now);
      setChanged(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => open || close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{confirmTitle(t, item.id)}</DialogTitle>
          <DialogDescription dir="auto">{confirmText({ t, plural, lang }, installation, shown)}</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} onSubmit={(e) => void submit(e)} className={FORM_STACK}>
          {/* One line on what to write. No autoFocus: confirming is the task, the note is optional (the dialog opens on
              it with a mouse, on its title on a touch screen: lib/open-focus.ts). */}
          <FormField id={`${id}-note`} label={t("Note (optional)")} hint={t("Who decided, and on which document.")}>
            {(p) => <Textarea {...p} rows={2} maxLength={500} dir="auto" value={note} onChange={(e) => setNote(e.target.value)} />}
          </FormField>
          {/* What confirming does, in sight above the buttons and read with «Confirm»: never behind a «?». Its icon and the
              text's own colour set it apart from the note's hint above, with no box to make a phone scroll (GOV.UK
              warning text). */}
          <p id={`${id}-recorded`} role="note" className="flex items-start gap-2 text-sm">
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
            {t("Your name and today's date are recorded with the confirmation and shown in the list.")}
          </p>
          <div aria-live="polite" className="empty:hidden">
            {changed ? (
              <Alert key={shown.fingerprint} ref={intoView}>
                <Info />
                <AlertDescription>
                  <p>{t("This item changed while you were reading it. It is shown again as it is now: read it, then confirm.")}</p>
                  {theirs ? (
                    <p className="wrap-anywhere" dir="auto">
                      {t("Note saved meanwhile by {0} on {1}: {2}", theirs.by ?? "—", dateTime(lang, theirs.at), theirs.note)}
                    </p>
                  ) : null}
                </AlertDescription>
              </Alert>
            ) : null}
            {failed ? (
              <div ref={intoView}>
                <ErrorNotice error={failed} />
              </div>
            ) : null}
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            {t("Cancel")}
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={busy} aria-describedby={`${id}-recorded`}>
            {busy ? <Spinner /> : null}
            {t("Confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
      {guard.prompt}
    </Dialog>
  );
}
