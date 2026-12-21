/**
 * A webhook's form (views/webhooks.js webhookForm): its endpoint, a description, the events it receives, and whether
 * it is on. A new one answers with its signing secret, which the page shows next, once (SecretDialog).
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Webhook } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { FieldError, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { ErrorNotice, errorWords } from "../../shell/ErrorNotice";
import { CheckField, FORM_STACK } from "../../shell/form";
import { fieldId, focusRefused, refusedOf, TextField } from "../../shell/formFields";
import { useUnsavedGuard } from "../../shell/unsaved";
import { NOT_SIGN_IN } from "../channels/parts";
import { changed, webhookBody, webhookFormOf, withEvent, type WebhookForm } from "./webhookForm";
import { EVENTS } from "./webhookWords";

const FORM = "webhook";
const EVENTS_ERROR = `${FORM}-events-error`;

export function WebhookDialog({
  webhook,
  onClose,
  onCreated,
  onSaved,
  onCloseAutoFocus,
}: {
  webhook: Webhook | null;
  onClose: () => void;
  /** An edit was saved: what was said about the webhook before (a test's result) may no longer hold. */
  onSaved?: (webhook: Webhook) => void;
  /** A new webhook was saved: its signing secret is shown next, once. */
  onCreated: (created: { webhook: Webhook; secret: string }) => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const write = can("config:write");
  const opened = React.useMemo(() => webhookFormOf(webhook), [webhook]);
  const [form, setForm] = React.useState(opened);
  const [busy, setBusy] = React.useState(false);
  const [refusal, setRefusal] = React.useState<unknown>(null);
  const [noEvents, setNoEvents] = React.useState(false);
  const content = React.useRef<HTMLFormElement>(null);
  const guard = useUnsavedGuard(write && changed(opened, form));
  const close = () => (busy ? undefined : guard.leave(onClose));

  const labels = { url: t("Endpoint URL"), description: t("Description (optional)"), events: t("Events"), enabled: t("Webhook enabled") };
  const refused = React.useMemo(() => refusedOf(refusal ? errorWords({ t, lang }, refusal, labels) : null), [refusal, t, lang]);
  React.useEffect(() => {
    if (refusal) focusRefused(content.current, FORM, refused);
  }, [refusal]);

  const set = (patch: Partial<WebhookForm>) => setForm((f) => ({ ...f, ...patch }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !write) return;
    setRefusal(null);
    if (!form.events.length) {
      setNoEvents(true);
      content.current?.querySelector<HTMLElement>(`#${fieldId(FORM, "events")} button[role=checkbox]`)?.focus();
      return;
    }
    setBusy(true);
    try {
      if (webhook) {
        const saved = await api<Webhook>(`/v1/admin/webhooks/${encodeURIComponent(webhook.id)}`, { method: "PATCH", body: webhookBody(form) });
        void queryClient.invalidateQueries({ queryKey: key("webhooks") });
        guard.allowNextMove();
        onSaved?.(saved);
        onClose();
      } else {
        const created = await api<{ webhook: Webhook; secret: string }>("/v1/admin/webhooks", { method: "POST", body: webhookBody(form) });
        void queryClient.invalidateQueries({ queryKey: key("webhooks") });
        guard.allowNextMove();
        onCreated(created);
      }
    } catch (err) {
      setRefusal(err);
    } finally {
      setBusy(false);
    }
  };

  const title = webhook ? (write ? t("Edit webhook") : t("Webhook")) : t("New webhook");
  return (
    <>
      <Dialog open onOpenChange={(o) => o || close()}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{t("Each event is sent to the endpoint as it happens, signed with the webhook's secret.")}</DialogDescription>
          </DialogHeader>
          <form id={FORM} ref={content} className={FORM_STACK} onSubmit={(e) => void submit(e)}>
            <TextField
              form={FORM}
              path="url"
              label={t("Endpoint URL")}
              type="url"
              inputMode="url"
              dir="ltr"
              {...NOT_SIGN_IN}
              required
              maxLength={2048}
              placeholder={t("e.g. {0}", "https://hooks.example.org/assistant")}
              readOnly={!write}
              // A new webhook opens on its address; an edit on its title, so the keyboard of a phone does not rise unasked.
              autoFocus={write && !webhook}
              value={form.url}
              onChange={(url) => set({ url })}
              refused={refused}
            />
            <TextField
              form={FORM}
              path="description"
              label={t("Description (optional)")}
              {...NOT_SIGN_IN}
              spellCheck
              maxLength={300}
              readOnly={!write}
              value={form.description}
              onChange={(description) => set({ description })}
              refused={refused}
            />
            <FieldSet id={fieldId(FORM, "events")} aria-describedby={noEvents ? EVENTS_ERROR : undefined} aria-invalid={noEvents || undefined}>
              <FieldLegend variant="label">{t("Events")}</FieldLegend>
              {/* Above the eleven choices, in sight where the focus goes (the first one). */}
              {noEvents ? <FieldError id={EVENTS_ERROR}>{t("Choose at least one event.")}</FieldError> : null}
              <div className="flex flex-col gap-3">
                {EVENTS.map(([code, words]) => (
                  <CheckField
                    key={code}
                    id={fieldId(FORM, `events-${code}`)}
                    label={t(words)}
                    // The code the calls carry, for whoever builds the receiving side.
                    hint={
                      <code className="font-mono text-xs break-all" dir="ltr">
                        {code}
                      </code>
                    }
                    checked={form.events.includes(code)}
                    onChange={(on) => {
                      setForm((f) => withEvent(f, code, on));
                      if (on) setNoEvents(false);
                    }}
                    disabled={!write}
                  />
                ))}
              </div>
            </FieldSet>
            <CheckField
              id={fieldId(FORM, "enabled")}
              label={t("Webhook enabled")}
              hint={t("Off, nothing is sent; the events of the meantime are not sent later.")}
              checked={form.enabled}
              onChange={(enabled) => set({ enabled })}
              disabled={!write}
            />
            <div aria-live="polite" className="flex flex-col gap-3 empty:hidden">
              {refusal ? <ErrorNotice error={refusal} labels={labels} /> : null}
            </div>
          </form>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              {write ? t("Cancel") : t("Close")}
            </Button>
            {write ? (
              <Button type="submit" form={FORM} disabled={busy}>
                {busy ? <Spinner aria-hidden="true" /> : null}
                {webhook ? t("Save") : t("Create")}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}
