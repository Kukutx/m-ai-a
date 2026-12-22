/**
 * Pieces the sign-in steps share, as the classic console draws them (measures in signin.css): the fields with their icons, "Show" in a password,
 * whose account a step is for, the rules of a new password while it is typed, and the other ways to sign in.
 */
import * as React from "react";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Avatar, AvatarFallback } from "@m-ai-a/ui/components/avatar";
import { Button } from "@m-ai-a/ui/components/button";
import { FieldError } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup, InputGroupButton } from "@m-ai-a/ui/components/input-group";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle, ChevronDown, CircleCheck, Circle } from "lucide-react";
import { TechnicalDetails } from "../shell/ErrorNotice";
import { lastTry, signInWords } from "./errors";
import { LockIcon, MailIcon, OrganizationIcon, OtherWaysIcon } from "./icons";

/** What is missing or malformed in a form's fields, by the field's id: said under each (Checked). */
const Marks = React.createContext<Readonly<Record<string, string>>>({});

/**
 * A sign-in form. A field left empty, or an address that is not one, is marked as the classic console marks it: in the
 * page's language under its field, the first one with the focus; never with the browser's bubble, which speaks the
 * browser's language. `onSubmit` runs once every field is right; a mark goes as its field is typed in.
 */
export function SignInForm({ onSubmit, children }: { onSubmit: (e: React.FormEvent<HTMLFormElement>) => void; children: React.ReactNode }) {
  const { t } = useI18n();
  const [marks, setMarks] = React.useState<Readonly<Record<string, string>>>({});
  const unmark = (e: React.FormEvent<HTMLFormElement>) => {
    const { id } = e.target as HTMLElement;
    if (marks[id]) setMarks((all) => Object.fromEntries(Object.entries(all).filter(([field]) => field !== id)));
  };
  return (
    <Marks.Provider value={marks}>
      <form
        noValidate
        onInput={unmark}
        onSubmit={(e) => {
          e.preventDefault();
          const refused = [...e.currentTarget.querySelectorAll("input")].filter((i) => i.id && !i.checkValidity());
          setMarks(Object.fromEntries(refused.map((i) => [i.id, i.validity.valueMissing ? t("Fill in this field.") : t("Enter an e-mail address, such as name@example.com.")])));
          if (refused.length) refused[0]!.focus();
          else onSubmit(e);
        }}
      >
        {children}
      </form>
    </Marks.Provider>
  );
}

/** A field with what the form found wrong in it, read with it. */
export function Checked({ id, "aria-describedby": describedBy, "aria-invalid": invalid, ...props }: React.ComponentProps<typeof Input>) {
  const mark = React.useContext(Marks)[id ?? ""];
  return <Input id={id} {...props} aria-invalid={mark ? true : invalid} aria-describedby={[describedBy, mark && `${id}-mark`].filter(Boolean).join(" ") || undefined} />;
}

/** Under the field: read with it as it takes the focus, so not an alert of its own. */
export function FieldMark({ id = "" }: { id?: string }) {
  const mark = React.useContext(Marks)[id];
  return mark ? (
    <FieldError id={`${id}-mark`} role={undefined}>
      {mark}
    </FieldError>
  ) : null;
}

/** A refused try, said above the fields where the eye starts again. */
export function FormError({ message }: { message: React.ReactNode }) {
  if (!message) return null;
  return (
    <Alert variant="destructive" role="alert">
      <AlertCircle aria-hidden="true" />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

/** A refused step's message (`own` in place of the usual one). With one try left, or none, it says that first, on a line of its own. */
export function refusal(err: unknown, t: (text: string, ...args: unknown[]) => string, own?: string): React.ReactNode {
  const first = lastTry(err);
  const { text, technical } = own ? { text: own, technical: null } : signInWords(err, t);
  if (!first && !technical) return text;
  return (
    <>
      {first ? <strong className="font-semibold">{t(first)}</strong> : null}
      <span>{text}</span>
      <TechnicalDetails text={technical} />
    </>
  );
}

/** What an ended sign-in leaves: the way back, as the step's main button, with the focus. */
export function StartAgain({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  return (
    <Button wrap type="button" variant="flat" size="xl" className="mt-2 w-full [form+&]:mt-4" autoFocus onClick={onClick}>
      {t("Back to sign-in")}
    </Button>
  );
}

/** The e-mail field, an envelope before it. */
export function EmailInput(props: React.ComponentProps<typeof Input>) {
  return (
    <>
      <InputGroup icon={<MailIcon />}>
        <Checked type="email" inputMode="email" autoComplete="username" spellCheck={false} inputSize="lg" {...props} />
      </InputGroup>
      <FieldMark id={props.id} />
    </>
  );
}

/** The id of the organization to sign in to, written where the server gives no list to choose from. */
export function OrganizationInput(props: React.ComponentProps<typeof Input>) {
  return (
    <>
      <InputGroup icon={<OrganizationIcon />}>
        <Checked placeholder="ten_…" autoComplete="off" autoCapitalize="none" spellCheck={false} inputSize="lg" {...props} />
      </InputGroup>
      <FieldMark id={props.id} />
    </>
  );
}

/**
 * A password field with a lock before it and "Show" in it (pressed while the password shows). `showName` names the button
 * after its field where a page has two ("Show the repeated password"); it starts with the visible "Show" (WCAG 2.5.3).
 */
export function PasswordInput({ showName, ...props }: Omit<React.ComponentProps<typeof Input>, "type"> & { showName: string }) {
  const { t } = useI18n();
  const [shown, setShown] = React.useState(false);
  return (
    <>
      <InputGroup
        icon={<LockIcon />}
        action={
          <InputGroupButton aria-pressed={shown} aria-controls={props.id} aria-label={showName} onClick={() => setShown((v) => !v)}>
            {t("Show")}
          </InputGroupButton>
        }
      >
        <Checked type={shown ? "text" : "password"} spellCheck={false} inputSize="lg" {...props} />
      </InputGroup>
      <FieldMark id={props.id} />
    </>
  );
}

/** Two letters for an address's avatar, as in the classic console: anna.rossi@example.org is AR, sara@example.org is SE. */
export function initials(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  const words = local.split(/[._+-]+/).filter(Boolean);
  return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? domain[0] ?? ""}`.toUpperCase() || "?";
}

/** Whose account the step is for, after the password, its address whole, with a way to another one while the sign-in goes on. */
export function AccountChip({ email, onChange }: { email: string; onChange?: () => void }) {
  const { t } = useI18n();
  const at = Math.max(0, email.lastIndexOf("@"));
  return (
    <div className="signin-account border">
      <Avatar className="size-9" aria-hidden="true">
        <AvatarFallback variant="brand">{initials(email)}</AvatarFallback>
      </Avatar>
      <div>
        {/* An address longer than the line goes on under it from its "@". */}
        <strong dir="auto" className="font-semibold text-heading">
          {email.slice(0, at)}
          <wbr />
          {email.slice(at)}
        </strong>
        <span className="text-muted-foreground">{t("Password correct")}</span>
        {onChange ? (
          <Button type="button" variant="link" size="inline" onClick={onChange}>
            {t("Change account")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Letters and digits only, without case: how the server compares a password with the e-mail and the organisation. */
const bare = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The rules of a new password the page can check while it is typed (NIST SP 800-63B-4, as the server's: 15 to 128
 * characters, no character classes, not the e-mail or the organisation's name, and the two the same). The server
 * checks them again, and also that it is not a common password.
 */
export function passwordChecks(password: string, again: string, { email, organisation }: { email: string; organisation?: string | null }) {
  const address = email.toLowerCase();
  const local = bare(address.split("@")[0] ?? "");
  const org = bare(organisation ?? "");
  const length = [...password.normalize("NFKC")].length;
  const checks: { key: "length" | "email" | "org" | "same"; met: boolean }[] = [
    { key: "length", met: length >= 15 && length <= 128 },
    { key: "email", met: !!password && !password.normalize("NFKC").toLowerCase().includes(address) && !(local.length >= 4 && bare(password).includes(local)) },
    ...(org.length >= 4 ? [{ key: "org" as const, met: !!password && !bare(password).includes(org) }] : []),
    { key: "same", met: !!password && password === again },
  ];
  return checks;
}

/** The rules as a list that follows the typing; each one says in words whether it is met (not by colour alone). */
export function PasswordRules({ id, checks }: { id: string; checks: ReturnType<typeof passwordChecks> }) {
  const { t } = useI18n();
  const text = {
    length: t("15 to 128 characters"),
    email: t("Does not contain your e-mail address"),
    org: t("Does not contain the organization's name"),
    same: t("The two passwords are the same"),
  };
  return (
    <ul id={id} aria-label={t("Password rules")} aria-live="polite" className="grid gap-1.75">
      {checks.map((c) => (
        // Read whole when it changes: the rule with whether it is met, not "(met)" alone.
        <li key={c.key} aria-atomic="true" className={`flex items-center gap-2.25 text-sm ${c.met ? "text-success" : "text-muted-foreground"}`}>
          {c.met ? <CircleCheck aria-hidden="true" className="size-4.5 shrink-0" /> : <Circle aria-hidden="true" className="size-4.5 shrink-0 text-input" />}
          <span>{text[c.key]}</span>
          <span className="sr-only">{c.met ? t("(met)") : t("(not met yet)")}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * "Other ways to sign in", closed until opened: the admin key (for automation and emergencies), or on a new
 * installation the ways it offers besides the key. Nothing to offer: nothing shown.
 */
export function OtherWays({ open, children }: { open?: boolean; children: React.ReactNode }) {
  const { t } = useI18n();
  const items = React.Children.toArray(children).filter(Boolean);
  if (!items.length) return null;
  return (
    <details open={open} className="signin-other group">
      <summary className="cursor-pointer list-none rounded-md font-medium text-foreground outline-none focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="signin-other-icon text-primary">
          <OtherWaysIcon />
        </span>
        {t("Other ways to sign in")}
        <ChevronDown aria-hidden="true" className="ms-auto size-4 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="grid gap-4">{items}</div>
    </details>
  );
}
