/**
 * A new customer (POST /v1/platform/tenants with `owner`) and the invitation of its first owner. The dialog asks only
 * for what the invitation needs; everything else is set later. No admin key is made: the owner gets a link by e-mail or,
 * where the e-mail did not leave, the operator is given it once to hand over. On the customer's page a notice says how
 * the invitation stands while nobody took it up, and sends it again, to the same address or the right one.
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { CreatedTenantWithOwner, InvitationLanguage, OrganizationSector, OwnerInvitationSent, TenantManagement } from "@m-ai-a/protocol";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Input } from "@m-ai-a/ui/components/input";
import { Label } from "@m-ai-a/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { msg, useI18n, type Lang } from "@m-ai-a/ui/i18n";
import { Check, Copy, MailCheck, MailWarning, Pencil, Plus, Send } from "lucide-react";
import { ApiError, api } from "../session/api";
import { useQueryKey } from "../session/session";
import { ErrorNotice } from "../shell/ErrorNotice";
import { FORM_STACK, FormField, FormRow, Note } from "../shell/form";
import { focusRefused, SelectField, TextField, type Refused } from "../shell/formFields";
import { useUnsavedGuard } from "../shell/unsaved";
import { useCopy } from "../signin/TotpEnrolment";
import { CodeInput, showProblem, useCodeCall } from "./codeStep";
import type { Customer } from "./health";
import { MANAGEMENT } from "./management";
import { usePlatformCan } from "./platformSession";
import { fullTime } from "./words";

/** The languages an invitation is written in, each by its own name. */
const LANGUAGES: readonly (readonly [InvitationLanguage, string])[] = [
  ["it", "Italiano"],
  ["en", "English"],
  ["zh", "中文"],
];
const invitationLanguage = (lang: Lang): InvitationLanguage => LANGUAGES.find(([l]) => l === lang)?.[0] ?? "en";

/** A refusal about one value goes under its field, by its API path; the others are said at the form's end. */
const FIELD_REFUSALS: Record<string, readonly [path: string, text: string]> = {
  external_id_taken: ["externalId", msg("Another customer has this identifier.")],
  address_is_operator: ["owner.email", msg("This address belongs to one of your operators: use another one for the customer.")],
  email_taken: ["owner.email", msg("Another person of this customer has this address.")],
};
const REFUSALS: Record<string, string> = {
  request_key_used: msg("This customer was created a moment ago, with the values you had entered before. Close this window: you find it in the list, where you can correct the address."),
  no_invitation: msg("The invitation was accepted in the meantime: there is nothing left to send."),
  organization_in_use: msg("Somebody else can already enter this customer's console: its owners invite people there. If no owner can sign in, recover its access in People."),
  tenant_suspended: msg("The customer is suspended: reactivate it before inviting anyone."),
  passwords_off: msg("This organisation signs in only through its single sign-on: no invitation with a password is possible."),
};
/** Refusals after which no new link can be made: the invitation is over, and with it whatever was typed for it. */
const OVER = ["no_invitation", "organization_in_use"];
const reasonOf = (error: unknown): string => (error instanceof ApiError && error.reason) || "";

/** What a refused call says at the end of the form; nothing when it is said at its field. */
function Problem({ error }: { error: unknown }) {
  const { t } = useI18n();
  const reason = reasonOf(error);
  if (!error || FIELD_REFUSALS[reason]) return null;
  return (
    <div ref={showProblem}>
      {REFUSALS[reason] ? (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{t(REFUSALS[reason])}</p>
          </AlertDescription>
        </Alert>
      ) : (
        <ErrorNotice error={error} />
      )}
    </div>
  );
}

/** The fields a refusal is about, with its sentence, until the person changes something; the first takes the focus. */
function useFieldRefusal(error: unknown, form: string, box: React.RefObject<HTMLElement | null>): Refused {
  const { t } = useI18n();
  const found = FIELD_REFUSALS[reasonOf(error)];
  const refused = React.useMemo(() => new Map(found ? [[found[0], t(found[1])]] : []), [found, t]);
  React.useEffect(() => focusRefused(box.current, form, refused), [refused, form, box]);
  return refused;
}

/** One choice of a few, each with what it means. */
function Choices<V extends string>({ name, label, value, onChange, options }: { name: string; label: string; value: V | ""; onChange: (v: V) => void; options: readonly (readonly [V, string, string])[] }) {
  return (
    <div className="flex flex-col gap-2">
      <p id={`${name}-label`} className="text-sm font-medium">
        {label}
      </p>
      <RadioGroup value={value} onValueChange={(v) => onChange(v as V)} aria-labelledby={`${name}-label`}>
        {options.map(([v, text, hint]) => (
          <div key={v} className="touch-option flex items-start gap-3 rounded-lg border p-3 has-data-[state=checked]:border-primary">
            <RadioGroupItem id={`${name}-${v}`} value={v} className="mt-0.5" aria-describedby={`${name}-${v}-hint`} />
            <div className="flex min-w-0 flex-col gap-1 wrap-anywhere hyphens-auto">
              <Label variant="strong" htmlFor={`${name}-${v}`}>
                {text}
              </Label>
              <p id={`${name}-${v}-hint`} className="text-sm text-muted-foreground">
                {hint}
              </p>
            </div>
          </div>
        ))}
      </RadioGroup>
    </div>
  );
}

/** The link that did not go by e-mail, shown this once: whom it is for, until when, and a button that copies it. */
function HandOver({ link }: { link: OwnerInvitationSent }) {
  const { t, lang } = useI18n();
  const [copied, copy] = useCopy();
  return (
    <div className="flex flex-col gap-4">
      <Alert variant="warning">
        <MailWarning aria-hidden="true" />
        <AlertTitle>{t("The e-mail was not sent: give the link to {0} yourself", link.email)}</AlertTitle>
        <AlertDescription>
          <p>{t("It is shown only now, opens once and works until {0}. Whoever has it becomes the owner: hand it over in a way only that person reads.", fullTime(lang, link.expiresAt))}</p>
        </AlertDescription>
      </Alert>
      <FormField id="invitation-link" label={t("Link to set the password")}>
        {(p) => <Input {...p} readOnly value={link.url ?? ""} onFocus={(e) => e.currentTarget.select()} />}
      </FormField>
      <div>
        <Button variant="outline" onClick={() => copy(link.url ?? "")}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          <span role="status">{copied ? t("Copied") : t("Copy the link")}</span>
        </Button>
      </div>
    </div>
  );
}

/** «New customer», for the roles that may create one. */
export function NewCustomerButton() {
  const { t } = useI18n();
  const can = usePlatformCan();
  const [open, setOpen] = React.useState(false);
  if (!can("platform:tenants.write")) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" />
        {t("New customer")}
      </Button>
      {open ? <NewCustomerDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Another customer with this name, once the person stopped typing: the server allows it, the operator should know. */
function useSameName(name: string): boolean {
  const key = useQueryKey();
  const [asked, setAsked] = React.useState("");
  const wanted = name.trim();
  React.useEffect(() => {
    const timer = setTimeout(() => setAsked(wanted), 400);
    return () => clearTimeout(timer);
  }, [wanted]);
  const found = useQuery({
    queryKey: key("platform", "customers", "name", asked),
    queryFn: ({ signal }) => api<{ items: Customer[] }>(`/v1/platform/tenants?${new URLSearchParams({ q: asked, limit: "200" })}`, { signal }),
    enabled: asked.length > 1,
  });
  const same = (x: string) => x.trim().toLocaleLowerCase() === wanted.toLocaleLowerCase();
  return wanted !== "" && asked === wanted && !!found.data?.items.some((c) => same(c.name));
}

const FORM = "new-customer";

export function NewCustomerDialog({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const box = React.useRef<HTMLFormElement>(null);
  const [name, setName] = React.useState("");
  const [sector, setSector] = React.useState<OrganizationSector | "">("");
  const [ownerName, setOwnerName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [language, setLanguage] = React.useState<InvitationLanguage>(() => invitationLanguage(lang));
  const [management, setManagement] = React.useState<TenantManagement>("status_only");
  const [externalId, setExternalId] = React.useState("");
  // One for this window: a second click, or a try again after an answer that never arrived, makes no second customer.
  const [requestKey] = React.useState(() => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join(""));
  const [made, setMade] = React.useState<CreatedTenantWithOwner | null>(null);
  const sameName = useSameName(name);
  const open = (id: string) => void navigate({ to: "/platform/customers/$tenantId/$tab", params: { tenantId: id, tab: "overview" } });

  const create = useCodeCall({
    send: (headers) =>
      api<CreatedTenantWithOwner>("/v1/platform/tenants", {
        method: "POST",
        body: {
          name: name.trim(),
          sector,
          management,
          ...(externalId.trim() ? { externalId: externalId.trim() } : {}),
          owner: { email: email.trim(), name: ownerName.trim(), language },
          requestKey,
        },
        headers,
      }),
    onSuccess: (answer) => {
      void queryClient.invalidateQueries({ queryKey: key("platform") });
      if (answer.invitation.url) return setMade(answer);
      guard.allowNextMove();
      onClose();
      open(answer.tenant.id);
    },
  });
  const dirty = !made && [name, ownerName, email, externalId, sector].some((v) => v.trim() !== "");
  const guard = useUnsavedGuard(dirty && !create.isPending);
  const refused = useFieldRefusal(create.error, FORM, box);
  const change =
    <V,>(set: (v: V) => void) =>
    (v: V) => {
      set(v);
      if (create.error) create.reset();
    };
  const ready = Boolean(name.trim() && sector && ownerName.trim() && email.trim() && create.complete);
  const close = () => (create.isPending ? undefined : guard.leave(onClose));

  if (made)
    return (
      <Dialog open onOpenChange={(o) => o || (onClose(), open(made.tenant.id))}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("Customer created")}</DialogTitle>
            <DialogDescription>
              <span className="wrap-anywhere">{t("{0}: its first owner still needs the link.", made.tenant.name)}</span>
            </DialogDescription>
          </DialogHeader>
          <HandOver link={made.invitation} />
          <DialogFooter>
            <Button
              onClick={() => {
                onClose();
                open(made.tenant.id);
              }}
            >
              {t("Go to the customer")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  return (
    <>
      <Dialog open onOpenChange={(o) => o || close()}>
        <DialogContent size="reader" className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("New customer")}</DialogTitle>
            <DialogDescription>{t("Its first owner gets an invitation. Logo, sites, limits and the rest are set later.")}</DialogDescription>
          </DialogHeader>
          <form
            id="new-customer-form"
            ref={box}
            className={FORM_STACK}
            onSubmit={(e) => {
              e.preventDefault();
              if (ready) create.submit();
            }}
          >
            <TextField
              form={FORM}
              path="name"
              label={t("Organisation's name")}
              hint={t("The invited person and their colleagues see it in the console.")}
              value={name}
              onChange={change(setName)}
              refused={refused}
              required
              maxLength={200}
              autoComplete="off"
            />
            {sameName ? (
              <div role="status">
                <Note id="same-name">{t("You already have a customer with this name. If it is a different organisation, go on.")}</Note>
              </div>
            ) : null}
            <Choices<OrganizationSector>
              name="sector"
              label={t("Kind of organisation")}
              value={sector}
              onChange={change(setSector)}
              options={[
                ["public", t("Public administration"), t("A municipality, a school, a public agency: the console speaks of offices and services.")],
                ["general", t("Company or other organisation"), t("A company, a shop, an association: the console speaks of groups, not of offices.")],
              ]}
            />
            <FormRow>
              <TextField
                form={FORM}
                path="owner.name"
                label={t("First owner's name")}
                value={ownerName}
                onChange={change(setOwnerName)}
                refused={refused}
                required
                maxLength={200}
                autoComplete="off"
              />
              <TextField
                form={FORM}
                path="owner.email"
                label={t("First owner's e-mail")}
                more={t("If this person already uses the console for another organisation, that access stays as it is: here they get a separate one, with a password of its own. An operator's address cannot be used.")}
                value={email}
                onChange={change(setEmail)}
                refused={refused}
                required
                type="email"
                maxLength={320}
                autoComplete="off"
              />
            </FormRow>
            <FormRow>
              <SelectField form={FORM} path="owner.language" label={t("Language of the invitation")} value={language} onChange={change(setLanguage)} options={LANGUAGES} />
              <TextField
                form={FORM}
                path="externalId"
                label={t("Your identifier (optional)")}
                placeholder={t("e.g. {0}", "CRM-0042")}
                value={externalId}
                onChange={change(setExternalId)}
                refused={refused}
                maxLength={200}
                autoComplete="off"
              />
            </FormRow>
            <Choices<TenantManagement>
              name="new-management"
              label={t("Who looks after it")}
              value={management}
              onChange={change(setManagement)}
              options={[
                ["status_only", t(MANAGEMENT.status_only), t("The customer manages itself; you see its state and figures. You can change it later.")],
                ["managed", t(MANAGEMENT.managed), t("Only if agreed with the customer: your operators enter its console without asking each time.")],
              ]}
            />
            {management === "managed" ? (
              <Note id="managed-told">
                {t("The invitation tells the owner so: what your operators may change, that conversations still need an owner's approval, that every entry is told by e-mail, and where to stop it.")}
              </Note>
            ) : null}
            <CodeInput id="new-customer-code" {...create.field} />
            <Problem error={create.error} />
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={create.isPending}>
              {t("Cancel")}
            </Button>
            <Button type="submit" form="new-customer-form" disabled={!ready || create.isPending}>
              {create.isPending ? <Spinner aria-hidden="true" /> : <Send aria-hidden="true" />}
              {t("Create and invite")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}

/**
 * On a customer's page while its first owner has not come in: whom the invitation went to, until when it works, that
 * nobody took it up yet, that it expired or could not be sent; and what the operator may do about it. For a customer that
 * is stopped only that its link does not work now, with no day to count on. A window opened from here stays until it is
 * closed, also when the invitation is accepted meanwhile.
 */
export function OwnerInvitationNotice({ customer: c }: { customer: Customer }) {
  const [dialog, setDialog] = React.useState<{ correct: boolean; customer: Customer } | null>(null);
  return (
    <>
      <InvitationState customer={c} onInvite={(correct) => setDialog({ correct, customer: c })} />
      {dialog ? <InviteAgainDialog customer={dialog.customer} correct={dialog.correct} over={!c.ownerInvitation} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

function InvitationState({ customer: c, onInvite }: { customer: Customer; onInvite: (correct: boolean) => void }) {
  const { t, lang } = useI18n();
  const can = usePlatformCan();
  const i = c.ownerInvitation;
  if (!i) return null;
  const whom = i.email ? (i.name ? `${i.name} (${i.email})` : i.email) : t("the first owner");
  if (c.status !== "active")
    return (
      <Alert className="mb-4">
        <MailCheck aria-hidden="true" />
        <AlertTitle>{t("Waiting for the first owner")}</AlertTitle>
        <AlertDescription>
          <p className="wrap-anywhere">
            {t("The invitation for {0} does not work while the customer is suspended. Once it is reactivated the link works again, if its 72 hours are not over; otherwise send a new one.", whom)}
          </p>
        </AlertDescription>
      </Alert>
    );
  const expired = i.status === "expired";
  const wrong = expired || i.sendFailed;
  const title = expired ? t("The first owner's invitation expired") : i.sendFailed ? t("The first owner's invitation does not appear to have been sent") : t("Waiting for the first owner");
  const until = fullTime(lang, i.expiresAt);
  const text = expired
    ? t("Nobody accepted the invitation for {0} by {1}: its link no longer works.", whom, until)
    : i.sentAt
      ? t("Invitation sent to {0} on {1}. It works until {2} and has not been accepted yet.", whom, fullTime(lang, i.sentAt), until)
      : i.sending
        ? t("The invitation for {0} is being sent. It works until {1}.", whom, until)
        : i.sendFailed
          ? t("The e-mail to {0} does not appear to have left. If its link was shown and handed over, it works until {1}; otherwise send it again: a new link takes its place.", whom, until)
          : t("This server sends no e-mail: the link for {0} was given to who created the customer. It works until {1} and has not been used yet.", whom, until);
  return (
    <Alert variant={wrong ? "warning" : "default"} className="mb-4">
      {wrong ? <MailWarning aria-hidden="true" /> : <MailCheck aria-hidden="true" />}
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col gap-2">
          <p className="wrap-anywhere">{text}</p>
          {wrong ? null : <p>{t("With it the owner sets a password and two-step verification, then finds the first steps in their console.")}</p>}
          {can("platform:tenants.write") ? (
            <div className="flex flex-wrap gap-2">
              <Button wrap size="sm" variant={wrong ? "default" : "outline"} onClick={() => onInvite(false)}>
                <Send aria-hidden="true" />
                {i.sentAt || i.sending || i.sendFailed || expired ? t("Send again") : t("New link")}
              </Button>
              <Button wrap size="sm" variant="outline" onClick={() => onInvite(true)}>
                <Pencil aria-hidden="true" />
                {t("Correct the address")}
              </Button>
            </div>
          ) : null}
        </div>
      </AlertDescription>
    </Alert>
  );
}

const AGAIN = "invite-again";

/**
 * A new link for the first owner, to the same address or the corrected one; the older link stops at once. `customer` as it
 * was when this opened; `over`: its invitation is no longer open, so what was typed here matters no more.
 */
function InviteAgainDialog({ customer: c, correct, over, onClose }: { customer: Customer; correct: boolean; over: boolean; onClose: () => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const box = React.useRef<HTMLFormElement>(null);
  const was = { email: c.ownerInvitation?.email ?? "", name: c.ownerInvitation?.name ?? "", language: c.ownerInvitation?.language ?? invitationLanguage(lang) };
  const [email, setEmail] = React.useState(was.email);
  const [name, setName] = React.useState(was.name);
  const [language, setLanguage] = React.useState<InvitationLanguage>(was.language);
  const [link, setLink] = React.useState<OwnerInvitationSent | null>(null);
  const send = useCodeCall({
    send: (headers) =>
      api<OwnerInvitationSent>(`/v1/platform/tenants/${encodeURIComponent(c.id)}/owner-invitation`, {
        method: "POST",
        body: correct ? { email: email.trim(), name: name.trim() || null, language } : {},
        headers,
      }),
    onSuccess: (answer) => {
      void queryClient.invalidateQueries({ queryKey: key("platform") });
      if (answer.url) setLink(answer);
      else onClose();
    },
    onError: (err) => {
      if (OVER.includes(reasonOf(err))) void queryClient.invalidateQueries({ queryKey: key("platform") });
    },
  });
  const ended = OVER.includes(reasonOf(send.error));
  const dirty = correct && !link && !over && !ended && (email !== was.email || name !== was.name || language !== was.language);
  const guard = useUnsavedGuard(dirty && !send.isPending);
  const refused = useFieldRefusal(send.error, AGAIN, box);
  const change =
    <V,>(set: (v: V) => void) =>
    (v: V) => {
      set(v);
      if (send.error) send.reset();
    };
  const ready = send.complete && (!correct || (email.trim() !== "" && dirty));
  const close = () => (send.isPending ? undefined : guard.leave(onClose));
  return (
    <>
      <Dialog open onOpenChange={(o) => o || close()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{link ? t("A new link is ready") : correct ? t("Correct the address") : t("Send the invitation again")}</DialogTitle>
            <DialogDescription>
              {ended ? (
                <span role="alert">{t(REFUSALS[reasonOf(send.error)]!)}</span>
              ) : link ? (
                t("The older link no longer works.")
              ) : correct ? (
                t("A new invitation goes to the right address. The link sent before stops working at once.")
              ) : (
                t("A new link goes to {0} and works for 72 hours. The one sent before stops working at once.", c.ownerInvitation?.email ?? t("the first owner"))
              )}
            </DialogDescription>
          </DialogHeader>
          {link ? (
            <HandOver link={link} />
          ) : ended ? null : (
            <form
              id="invite-again-form"
              ref={box}
              className={FORM_STACK}
              onSubmit={(e) => {
                e.preventDefault();
                if (ready) send.submit();
              }}
            >
              {correct ? (
                <>
                  <TextField form={AGAIN} path="owner.email" label={t("First owner's e-mail")} value={email} onChange={change(setEmail)} refused={refused} required type="email" maxLength={320} autoComplete="off" />
                  <FormRow>
                    <TextField form={AGAIN} path="owner.name" label={t("First owner's name (optional)")} value={name} onChange={change(setName)} maxLength={200} autoComplete="off" />
                    <SelectField form={AGAIN} path="owner.language" label={t("Language of the invitation")} value={language} onChange={change(setLanguage)} options={LANGUAGES} />
                  </FormRow>
                </>
              ) : null}
              <CodeInput id="invite-again-code" {...send.field} />
              <Problem error={send.error} />
            </form>
          )}
          <DialogFooter>
            {link || ended ? (
              <Button onClick={onClose}>{t("Close")}</Button>
            ) : (
              <>
                <Button variant="outline" onClick={close} disabled={send.isPending}>
                  {t("Cancel")}
                </Button>
                <Button type="submit" form="invite-again-form" disabled={!ready || send.isPending}>
                  {send.isPending ? <Spinner aria-hidden="true" /> : <Send aria-hidden="true" />}
                  {t("Send")}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}
