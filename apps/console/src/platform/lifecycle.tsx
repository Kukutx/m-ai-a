/**
 * A customer's lifecycle in the provider console (platform API, 1.0.55): its state with the suspension's reason,
 * suspending and reactivating it, its deletion scheduled days ahead with the name typed again (cancellable until
 * then), the daily token ceiling for the whole organisation, and the recovery of access when no owner can sign in.
 * The server decides every step and writes it to the customer's audit log and the platform log; the buttons follow the
 * operator's role.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Recovery, RecoveryStatus, SuspensionCategory } from "@m-ai-a/protocol";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Field, FieldDescription, FieldLabel } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { ACTION_ICONS, RowAction, type ActionName } from "@m-ai-a/ui/components/row-actions";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Textarea } from "@m-ai-a/ui/components/textarea";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { CalendarX, CirclePause, KeyRound } from "lucide-react";
import { formats } from "../format";
import { ApiError, api } from "../session/api";
import { useQueryKey } from "../session/session";
import { ErrorNotice, LoadError } from "../shell/ErrorNotice";
import { FactList, type Fact } from "../shell/FactList";
import { Section } from "../shell/Section";
import { LongText } from "../shell/LongText";
import { useUnsavedGuard } from "../shell/unsaved";
import { CodeInput, showProblem, useCodeCall } from "./codeStep";
import { type Customer, SUSPENSION_REASON, StatusBadge } from "./health";
import { usePlatformCan } from "./platformSession";
import { day, fullTime } from "./words";

/** The reasons an operator picks from, in the order offered. */
export const SUSPENSION_CATEGORIES: readonly SuspensionCategory[] = ["non_payment", "contract_ended", "customer_request", "security", "abuse", "other"];

const path = (c: Pick<Customer, "id">, rest = "") => `/v1/platform/tenants/${encodeURIComponent(c.id)}${rest}`;

/** Why the server refused a step, in plain words; any other refusal is said as everywhere else (ErrorNotice). */
const REFUSALS: Record<string, string> = {
  name_mismatch: msg("The name typed is not exactly the customer's name."),
  tenant_active: msg("Suspend the customer before scheduling its deletion."),
  deletion_scheduled: msg("Its deletion is scheduled: cancel the deletion first."),
  no_deletion: msg("No deletion is scheduled any more: reload the page."),
  not_suspended: msg("A reason goes with a suspension only."),
  not_on_record: msg("This address is not an owner of the organisation: tick the new address and give where its written request is kept."),
  address_on_record: msg("This address is already a person of the organisation: recover it as an owner on record."),
  user_disabled: msg("This owner is disabled: the organisation can enable them again, or ask for a new address."),
  recovery_open: msg("A recovery of this organisation is already open: cancel it first."),
  passwords_off: msg("This organisation signs in only through its single sign-on: its access is recovered there."),
  mail_off: msg("E-mail is not set up on this server, and a recovery sends its link by e-mail only."),
  second_operator_required: msg("A recovery to a new address is approved by another operator, not the one who started it."),
  not_awaiting: msg("This recovery is no longer waiting for an approval: reload the page."),
  not_open: msg("This recovery is no longer open: reload the page."),
};

/** A refused step, brought into view: its own sentence when there is one, else the console's usual notice. */
function StepError({ error }: { error: unknown }) {
  const { t } = useI18n();
  const own = error instanceof ApiError && error.reason ? REFUSALS[error.reason] : undefined;
  return (
    <div ref={showProblem}>
      {own ? (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{t(own)}</p>
          </AlertDescription>
        </Alert>
      ) : (
        <ErrorNotice error={error} />
      )}
    </div>
  );
}

/** After a step: every view of the platform area reads the customer again (its list, its page, the log). */
function useRefresh() {
  const key = useQueryKey();
  const queryClient = useQueryClient();
  return React.useCallback(() => void queryClient.invalidateQueries({ queryKey: key("platform") }), [key, queryClient]);
}

/** The suspension's reason in words: its category, then what the operator wrote. */
function ReasonText({ customer: c }: { customer: Customer }) {
  const { t } = useI18n();
  if (!c.suspensionReason) return null;
  return (
    <span className="wrap-anywhere">
      {t(SUSPENSION_REASON[c.suspensionReason.category])}
      {c.suspensionReason.text ? ` — ${c.suspensionReason.text}` : ""}
    </span>
  );
}

type Step = "suspend" | "reactivate" | "delete" | "undelete";

/** The steps an operator's role allows on this customer now. */
function stepsFor(c: Customer, can: (p: Parameters<ReturnType<typeof usePlatformCan>>[0]) => boolean): Step[] {
  const out: Step[] = [];
  if (c.status === "active") {
    if (can("platform:tenants.write")) out.push("suspend");
    return out;
  }
  if (c.deletion) {
    if (can("platform:tenants.write")) out.push("undelete");
    return out;
  }
  if (can("platform:tenants.write")) out.push("reactivate");
  if (can("platform:tenants.delete")) out.push("delete");
  return out;
}

const STEP_LABEL: Record<Step, string> = {
  suspend: msg("Suspend"),
  reactivate: msg("Reactivate"),
  delete: msg("Schedule deletion"),
  undelete: msg("Cancel the deletion"),
};

const STEP_ACTION: Record<Step, ActionName> = { suspend: "pause", reactivate: "power", delete: "delete", undelete: "restore" };

function StepButton({ step, onClick, size }: { step: Step; onClick: () => void; size?: "sm" }) {
  const { t } = useI18n();
  const Icon = ACTION_ICONS[STEP_ACTION[step]];
  return (
    <Button wrap variant={step === "reactivate" || step === "undelete" ? "default" : step === "delete" ? "destructive" : "outline"} size={size} onClick={onClick}>
      <Icon aria-hidden="true" />
      {t(STEP_LABEL[step])}
    </Button>
  );
}

function StepDialog({ step, customer, onClose }: { step: Step; customer: Customer; onClose: () => void }) {
  if (step === "suspend") return <SuspendDialog customer={customer} onClose={onClose} />;
  if (step === "reactivate") return <ReactivateDialog customer={customer} onClose={onClose} />;
  if (step === "delete") return <DeleteDialog customer={customer} onClose={onClose} />;
  return <UndeleteDialog customer={customer} onClose={onClose} />;
}

/**
 * Under the customer's name while it is not active: suspended (since when, why, what that means) or its deletion
 * scheduled (when, by whom), with the step that undoes it when the operator's role allows.
 */
export function LifecycleNotice({ customer: c }: { customer: Customer }) {
  const { t, lang } = useI18n();
  const can = usePlatformCan();
  const [step, setStep] = React.useState<Step | null>(null);
  if (c.status === "active") return null;
  const undo = stepsFor(c, can).find((s) => s === "reactivate" || s === "undelete");
  return (
    <Alert variant={c.deletion ? "destructive" : "warning"} className="mb-4">
      {c.deletion ? <CalendarX /> : <CirclePause />}
      <AlertTitle>{c.deletion ? t("Deletion scheduled for {0}", fullTime(lang, c.deletion.scheduledFor)) : t("Customer suspended")}</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col gap-2">
          {c.deletion ? (
            <p>{t("On that day its assistants, knowledge, conversations, people and settings are deleted for good. Until then the deletion can be cancelled.")}</p>
          ) : (
            <p>{t("Its sites do not answer, its people cannot sign in and its keys do not work. Its data is kept.")}</p>
          )}
          {c.suspensionReason ? (
            <p>
              {t("Reason")}: <ReasonText customer={c} />
            </p>
          ) : null}
          {c.deletion ? <p>{t("Asked by {0} on {1}: {2}", c.deletion.requestedBy, day(lang, c.deletion.requestedAt), c.deletion.reason)}</p> : null}
          {undo ? (
            <div>
              <StepButton step={undo} size="sm" onClick={() => setStep(undo)} />
            </div>
          ) : null}
        </div>
      </AlertDescription>
      {step ? <StepDialog step={step} customer={c} onClose={() => setStep(null)} /> : null}
    </Alert>
  );
}

/** The customer's state on its Settings tab: the facts, then the steps the operator may take. */
export function LifecycleSection({ customer: c }: { customer: Customer }) {
  const { t, lang } = useI18n();
  const can = usePlatformCan();
  const [step, setStep] = React.useState<Step | null>(null);
  const steps = stepsFor(c, can);
  const facts: Fact[] = [
    { name: t("State"), value: <StatusBadge customer={c} /> },
    ...(c.suspendedAt ? [{ name: t("Suspended since"), value: fullTime(lang, c.suspendedAt) }] : []),
    ...(c.suspensionReason ? [{ name: t("Reason"), value: <ReasonText customer={c} /> }] : []),
    ...(c.deletion
      ? [
          {
            name: t("Deletion"),
            value: (
              <span className="flex flex-col gap-1">
                <Badge wrap variant="attention">{t("Deleted on {0}", fullTime(lang, c.deletion.scheduledFor))}</Badge>
                <span className="text-sm text-muted-foreground">{t("Asked by {0} on {1}: {2}", c.deletion.requestedBy, day(lang, c.deletion.requestedAt), c.deletion.reason)}</span>
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Section
      title={t("State")}
      description={t("A suspended customer keeps its data, but its sites do not answer and its people cannot sign in. A customer is deleted only once suspended, at least 7 days after the deletion is scheduled.")}
    >
      <FactList label={t("State")} facts={facts} />
      {steps.length ? (
        <div className="flex flex-wrap gap-2">
          {steps.map((s) => (
            <StepButton key={s} step={s} onClick={() => setStep(s)} />
          ))}
        </div>
      ) : null}
      {step ? <StepDialog step={step} customer={c} onClose={() => setStep(null)} /> : null}
    </Section>
  );
}

/** A dialog's frame: its title and line, the form, and Cancel (or `leave`) beside the step's own button. */
function StepFrame({
  id,
  leave,
  title,
  description,
  onClose,
  submit,
  ready,
  pending,
  destructive,
  confirms,
  typed = false,
  children,
  onSubmit,
}: {
  id: string;
  /** The button that leaves things as they are, where the step itself cancels something: «Cancel» would say either. */
  leave?: string;
  title: string;
  description: string;
  onClose: () => void;
  submit: string;
  ready: boolean;
  pending: boolean;
  destructive?: boolean;
  /** Asks a yes, with a code at most: a card in the middle of a phone, where a form takes the whole screen. */
  confirms?: boolean;
  /** Holds something the person typed (a reason, a ticket): every way out but the step itself asks first. */
  typed?: boolean;
  children: React.ReactNode;
  onSubmit: () => void;
}) {
  const { t } = useI18n();
  const guard = useUnsavedGuard(typed);
  // While it is being sent the window stays: closed, the step would be made all the same, and nobody told how it went.
  return (
    <Dialog open onOpenChange={(o) => o || pending || guard.leave(onClose)}>
      <DialogContent size={confirms ? "default" : "reader"} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <span className="wrap-anywhere">{title}</span>
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {/* A step that asks nothing has an empty form: it takes no room, nor the gap before it. */}
        <form
          id={id}
          className="flex flex-col gap-5 empty:hidden"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !pending) onSubmit();
          }}
        >
          {children}
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => guard.leave(onClose)}>
            {leave ?? t("Cancel")}
          </Button>
          <Button wrap type="submit" form={id} variant={destructive ? "destructive" : "default"} disabled={!ready || pending}>
            {pending ? <Spinner aria-hidden="true" /> : null}
            {submit}
          </Button>
        </DialogFooter>
      </DialogContent>
      {guard.prompt}
    </Dialog>
  );
}

/** A step's call; on success the platform area reads again and the dialog closes. */
function useStep<T>(fn: () => Promise<T>, onClose: () => void) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
}

/** The same for a step confirmed with the operator's code: the code goes in its header. */
function useCodeStep<T>(send: (headers: Readonly<Record<string, string>>) => Promise<T>, onClose: () => void) {
  const refresh = useRefresh();
  return useCodeCall({
    send,
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
}

export function SuspendDialog({ customer: c, onClose }: { customer: Customer; onClose: () => void }) {
  const { t } = useI18n();
  const [category, setCategory] = React.useState<SuspensionCategory>("non_payment");
  const [text, setText] = React.useState("");
  const save = useCodeStep(
    (headers) => api<Customer>(path(c), { method: "PATCH", body: { status: "suspended", suspensionReason: { category, text: text.trim() } }, headers }),
    onClose,
  );
  return (
    <StepFrame
      id="suspend-form"
      title={t("Suspend {0}", c.name)}
      description={t("Its sites stop answering at once, answers in progress end, its people cannot sign in and its keys stop working. Its data is kept, and you can reactivate it at any time.")}
      onClose={onClose}
      submit={t("Suspend")}
      typed={text.trim() !== ""}
      ready={save.complete}
      pending={save.isPending}
      onSubmit={() => save.submit()}
    >
      <RadioGroup value={category} onValueChange={(v) => setCategory(v as SuspensionCategory)} aria-label={t("Reason")}>
        {SUSPENSION_CATEGORIES.map((v) => (
          <div key={v} className="touch-option flex items-center gap-3">
            <RadioGroupItem id={`suspend-${v}`} value={v} />
            <FieldLabel variant="option" htmlFor={`suspend-${v}`}>{t(SUSPENSION_REASON[v])}</FieldLabel>
          </div>
        ))}
      </RadioGroup>
      <Field>
        <FieldLabel htmlFor="suspend-text">{t("Note")}</FieldLabel>
        <Textarea id="suspend-text" rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} aria-describedby="suspend-text-hint" />
        <FieldDescription id="suspend-text-hint">{t("Optional: the ticket, the contract, what was agreed. The customer reads it in its audit log.")}</FieldDescription>
      </Field>
      <CodeInput id="suspend-code" {...save.field} />
      {save.error ? <StepError error={save.error} /> : null}
    </StepFrame>
  );
}

function ReactivateDialog({ customer: c, onClose }: { customer: Customer; onClose: () => void }) {
  const { t } = useI18n();
  const save = useStep(() => api<Customer>(path(c), { method: "PATCH", body: { status: "active" } }), onClose);
  return (
    <StepFrame
      id="reactivate-form"
      confirms
      title={t("Reactivate {0}", c.name)}
      description={t("Its sites answer again, its people can sign in and its keys work again. The suspension's reason is cleared.")}
      onClose={onClose}
      submit={t("Reactivate")}
      ready
      pending={save.isPending}
      onSubmit={() => save.mutate()}
    >
      {save.error ? <StepError error={save.error} /> : null}
    </StepFrame>
  );
}

export function DeleteDialog({ customer: c, onClose }: { customer: Customer; onClose: () => void }) {
  const { t } = useI18n();
  const [name, setName] = React.useState("");
  const [reason, setReason] = React.useState("");
  const save = useCodeStep(
    (headers) => api<void>(path(c), { method: "DELETE", body: { confirmName: name, reason: reason.trim() }, headers }),
    onClose,
  );
  // Exactly the name, as the server checks it: no trimming, no case folding.
  const ready = name === c.name && reason.trim().length > 0 && save.complete;
  return (
    <StepFrame
      id="delete-form"
      title={t("Schedule the deletion of {0}", c.name)}
      description={t("The customer and everything it owns are deleted for good after at least 7 days. Until then you can cancel it, and the customer stays suspended. Its owners are told by e-mail.")}
      onClose={onClose}
      submit={t("Schedule deletion")}
      typed={reason.trim() !== ""}
      ready={ready}
      pending={save.isPending}
      destructive
      onSubmit={() => save.submit()}
    >
      <Field>
        <FieldLabel htmlFor="delete-name">
          {t("Type the customer's name to confirm")}
        </FieldLabel>
        <Input id="delete-name" autoComplete="off" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} aria-describedby="delete-name-hint" />
        <FieldDescription id="delete-name-hint">{t("The customer's name: {0}", c.name)}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="delete-reason">{t("Reason")}</FieldLabel>
        <Textarea id="delete-reason" rows={2} maxLength={1000} required value={reason} onChange={(e) => setReason(e.target.value)} aria-describedby="delete-reason-hint" />
        <FieldDescription id="delete-reason-hint">{t("Kept with the deletion and written in the platform log.")}</FieldDescription>
      </Field>
      <CodeInput id="delete-code" {...save.field} />
      {save.error ? <StepError error={save.error} /> : null}
    </StepFrame>
  );
}

export function UndeleteDialog({ customer: c, onClose }: { customer: Customer; onClose: () => void }) {
  const { t, lang } = useI18n();
  const save = useStep(() => api<Customer>(path(c, "/deletion"), { method: "DELETE" }), onClose);
  return (
    <StepFrame
      id="undelete-form"
      confirms
      title={t("Cancel the deletion of {0}", c.name)}
      description={
        c.deletion
          ? t("Nothing is deleted on {0}. The customer stays suspended until you reactivate it. Its owners are told by e-mail.", fullTime(lang, c.deletion.scheduledFor))
          : t("The customer stays suspended until you reactivate it.")
      }
      onClose={onClose}
      leave={t("Close")}
      submit={t("Cancel the deletion")}
      ready
      pending={save.isPending}
      onSubmit={() => save.mutate()}
    >
      {save.error ? <StepError error={save.error} /> : null}
    </StepFrame>
  );
}

/** The daily token ceiling's value and, for an operator who may set limits, a way to change it. */
export function CeilingValue({ customer: c, used }: { customer: Customer; used: React.ReactNode }) {
  const { t, lang } = useI18n();
  const can = usePlatformCan();
  const [open, setOpen] = React.useState(false);
  const ceiling = c.dailyTokenCeiling;
  return (
    <span className="flex w-max max-w-full items-center gap-3">
      <span className="flex min-w-0 flex-col gap-1">
        <span>{ceiling ? t("{0} tokens a day", formats(lang).num(ceiling)) : t("None: each site's own daily budget applies")}</span>
        {ceiling ? used : null}
      </span>
      {/* Beside both lines: beside the first alone, a finger's square would cover the second. */}
      {can("platform:limits.write") ? <RowAction action="edit" name={t("Change")} className="-my-2 shrink-0" onClick={() => setOpen(true)} /> : null}
      {open ? <CeilingDialog customer={c} onClose={() => setOpen(false)} /> : null}
    </span>
  );
}

export function CeilingDialog({ customer: c, onClose }: { customer: Customer; onClose: () => void }) {
  const { t, lang } = useI18n();
  const [limited, setLimited] = React.useState(c.dailyTokenCeiling !== null);
  const [value, setValue] = React.useState(c.dailyTokenCeiling !== null ? String(c.dailyTokenCeiling) : "");
  const tokens = Number(value.replace(/\D/g, ""));
  const save = useStep(() => api<Customer>(path(c, "/token-ceiling"), { method: "PUT", body: { dailyTokenCeiling: limited ? tokens : null } }), onClose);
  const ready = !limited || (Number.isInteger(tokens) && tokens > 0 && tokens <= 2_000_000_000);
  return (
    <StepFrame
      id="ceiling-form"
      title={t("Daily ceiling of {0}", c.name)}
      description={t("Tokens a day for the whole organisation, every site together, counted as the sites' daily budgets are. Each answer checks it as it starts, so answers already running may go a little past it. Past it, until midnight UTC, its answers are quotes from its sources. The customer sees it.")}
      onClose={onClose}
      submit={t("Save")}
      ready={ready}
      pending={save.isPending}
      typed={limited && value !== "" && tokens !== c.dailyTokenCeiling}
      onSubmit={() => save.mutate()}
    >
      <RadioGroup value={limited ? "on" : "off"} onValueChange={(v) => setLimited(v === "on")} aria-label={t("Daily ceiling for the whole organisation")}>
        <div className="touch-option flex items-center gap-3">
          <RadioGroupItem id="ceiling-off" value="off" />
          <FieldLabel variant="option" htmlFor="ceiling-off">{t("None: each site's own daily budget applies")}</FieldLabel>
        </div>
        <div className="touch-option flex items-center gap-3">
          <RadioGroupItem id="ceiling-on" value="on" />
          <FieldLabel variant="option" htmlFor="ceiling-on">{t("A ceiling for the whole organisation")}</FieldLabel>
        </div>
      </RadioGroup>
      {limited ? (
        <Field>
          <FieldLabel htmlFor="ceiling-value">{t("Tokens a day")}</FieldLabel>
          <Input
            id="ceiling-value"
            inputMode="numeric"
            className="w-48 max-w-full"
            value={value}
            onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 10))}
            aria-describedby="ceiling-value-hint"
          />
          {/* The value grouped as people read it: 3.000.000, not 3000000. */}
          <FieldDescription id="ceiling-value-hint">{tokens > 0 ? t("{0} tokens a day", formats(lang).num(tokens)) : "\u00a0"}</FieldDescription>
        </Field>
      ) : null}
      {save.error ? <StepError error={save.error} /> : null}
    </StepFrame>
  );
}

const RECOVERY_STATUS: Record<RecoveryStatus, string> = {
  awaiting_approval: msg("Waiting for a second operator"),
  waiting: msg("Link to be sent on {0}"),
  sent: msg("Link sent"),
  cancelled: msg("Cancelled"),
};

/** A recovery's state as a badge, with when its link goes while it waits. */
function RecoveryBadge({ r }: { r: Recovery }) {
  const { t, lang } = useI18n();
  if (r.status === "waiting") return <Badge wrap variant="warning">{t(RECOVERY_STATUS.waiting, r.sendAfter ? fullTime(lang, r.sendAfter) : "")}</Badge>;
  return <Badge wrap variant={r.status === "sent" ? "success" : r.status === "awaiting_approval" ? "warning" : "neutral"}>{t(RECOVERY_STATUS[r.status])}</Badge>;
}

/**
 * Recovery of access, for a customer none of whose owners can sign in: a link to set a password goes by e-mail only,
 * after a wait, to an owner on record, or to a new address the customer asked for in writing and a second operator
 * approved. The customer's owners are told at once and may cancel it until then.
 */
export function Recoveries({ customer: c }: { customer: Customer }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const refresh = useRefresh();
  const [starting, setStarting] = React.useState(false);
  const [approving, setApproving] = React.useState<Recovery | null>(null);
  const list = useQuery({
    queryKey: key("platform", "recoveries", c.id),
    queryFn: ({ signal }) => api<{ items: Recovery[] }>(path(c, "/recoveries"), { signal }),
  });
  const cancel = useMutation({
    mutationFn: (r: Recovery) => api<Recovery>(`/v1/platform/recoveries/${encodeURIComponent(r.id)}/cancel`, { method: "POST" }),
    onSuccess: refresh,
  });
  const open = list.data?.items.some((r) => r.status === "waiting" || r.status === "awaiting_approval") ?? false;
  return (
    <Section
      title={t("Recovery of access")}
      description={t("When none of its owners can sign in. The link to set a password goes by e-mail only, after a wait of at least 24 hours; the owners are told at once and can cancel it.")}
    >
      {list.isPending ? (
        <Skeleton className="h-20 w-full" />
      ) : list.isError && !list.data ? (
        <LoadError title={t("The recoveries could not be loaded")} error={list.error} retry={() => void list.refetch()} />
      ) : list.data.items.length ? (
        <ul className="flex flex-col divide-y rounded-lg border bg-card text-sm">
          {list.data.items.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 p-4 sm:px-4.5">
              <div className="flex flex-wrap items-center gap-2">
                <RecoveryBadge r={r} />
                <span className="font-medium wrap-anywhere"><LongText>{r.email}</LongText></span>
                {r.newAddress ? <Badge variant="neutral">{t("New address")}</Badge> : null}
              </div>
              <p className="text-muted-foreground wrap-anywhere">
                <LongText>{t("Started by {0} on {1}, ticket {2}: {3}", r.requestedBy, day(lang, r.requestedAt), r.ticket, r.reason)}</LongText>
              </p>
              {r.writtenRequest ? <p className="text-muted-foreground wrap-anywhere">{t("Written request: {0}", r.writtenRequest)}</p> : null}
              {r.cancelledBy ? <p className="text-muted-foreground wrap-anywhere"><LongText>{t("Cancelled by {0}", r.cancelledBy)}</LongText></p> : null}
              {r.status === "waiting" || r.status === "awaiting_approval" ? (
                <div className="flex flex-wrap gap-2">
                  {r.status === "awaiting_approval" ? (
                    <Button wrap size="sm" onClick={() => setApproving(r)}>
                      {t("Approve")}
                    </Button>
                  ) : null}
                  <Button wrap size="sm" variant="outline" disabled={cancel.isPending} onClick={() => cancel.mutate(r)}>
                    {t("Cancel the recovery")}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{t("No recovery of access so far.")}</p>
      )}
      {cancel.error ? <StepError error={cancel.error} /> : null}
      {!open && c.status === "active" ? (
        <div>
          <Button wrap variant="outline" onClick={() => setStarting(true)}>
            <KeyRound aria-hidden="true" />
            {t("Start a recovery")}
          </Button>
        </div>
      ) : null}
      {starting ? <StartRecoveryDialog customer={c} onClose={() => setStarting(false)} /> : null}
      {approving ? <ApproveRecoveryDialog recovery={approving} onClose={() => setApproving(null)} /> : null}
    </Section>
  );
}

export function StartRecoveryDialog({ customer: c, onClose }: { customer: Customer; onClose: () => void }) {
  const { t } = useI18n();
  const [email, setEmail] = React.useState("");
  const [fresh, setFresh] = React.useState(false);
  const [written, setWritten] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [ticket, setTicket] = React.useState("");
  const save = useCodeStep(
    (headers) =>
      api<Recovery>(path(c, "/recoveries"), {
        method: "POST",
        body: { email: email.trim(), reason: reason.trim(), ticket: ticket.trim(), ...(fresh ? { newAddress: { writtenRequest: written.trim() } } : {}) },
        headers,
      }),
    onClose,
  );
  const ready = /^\S+@\S+\.\S+$/.test(email.trim()) && reason.trim().length > 0 && ticket.trim().length > 0 && (!fresh || written.trim().length > 0) && save.complete;
  return (
    <StepFrame
      id="recovery-form"
      title={t("Recovery of access to {0}", c.name)}
      description={t("The link goes by e-mail only, never to you. Every owner is told at once and can cancel it until it is sent.")}
      onClose={onClose}
      submit={t("Start the recovery")}
      typed={[email, reason, ticket, written].some((v) => v.trim() !== "")}
      ready={ready}
      pending={save.isPending}
      onSubmit={() => save.submit()}
    >
      <Field>
        <FieldLabel htmlFor="recovery-email">{t("E-mail address")}</FieldLabel>
        <Input id="recovery-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} aria-describedby="recovery-email-hint" />
        <FieldDescription id="recovery-email-hint">
          {fresh ? t("An address not yet in the organisation: it becomes an owner once a second operator approves.") : t("An owner on record of the organisation.")}
        </FieldDescription>
      </Field>
      <div className="touch-option flex items-start gap-3">
        <Checkbox id="recovery-new" checked={fresh} onCheckedChange={(v) => setFresh(v === true)} className="mt-0.5" />
        <FieldLabel variant="option" htmlFor="recovery-new">
          {t("A new address, asked for in writing by the organisation")}
        </FieldLabel>
      </div>
      {fresh ? (
        <Field>
          <FieldLabel htmlFor="recovery-written">{t("Where the written request is kept")}</FieldLabel>
          <Input id="recovery-written" maxLength={500} value={written} onChange={(e) => setWritten(e.target.value)} aria-describedby="recovery-written-hint" />
          <FieldDescription id="recovery-written-hint">{t("A protocol number or a document reference.")}</FieldDescription>
        </Field>
      ) : null}
      <Field>
        <FieldLabel htmlFor="recovery-reason">{t("Reason")}</FieldLabel>
        <Textarea id="recovery-reason" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <Field>
        <FieldLabel htmlFor="recovery-ticket">{t("Ticket")}</FieldLabel>
        <Input id="recovery-ticket" maxLength={200} value={ticket} onChange={(e) => setTicket(e.target.value)} />
      </Field>
      <CodeInput id="recovery-code" {...save.field} />
      {save.error ? <StepError error={save.error} /> : null}
    </StepFrame>
  );
}

export function ApproveRecoveryDialog({ recovery: r, onClose }: { recovery: Recovery; onClose: () => void }) {
  const { t } = useI18n();
  const save = useCodeStep((headers) => api<Recovery>(`/v1/platform/recoveries/${encodeURIComponent(r.id)}/approve`, { method: "POST", headers }), onClose);
  return (
    <StepFrame
      id="approve-form"
      confirms
      title={t("Approve the recovery to {0}", r.email)}
      description={t("Only an operator other than the one who started it approves. The wait starts now; then the address becomes an owner and gets its link.")}
      onClose={onClose}
      submit={t("Approve")}
      ready={save.complete}
      pending={save.isPending}
      onSubmit={() => save.submit()}
    >
      <p className="text-sm text-muted-foreground wrap-anywhere">{t("Written request: {0}", r.writtenRequest ?? "")}</p>
      <CodeInput id="approve-code" {...save.field} />
      {save.error ? <StepError error={save.error} /> : null}
    </StepFrame>
  );
}
