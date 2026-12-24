/**
 * The console's one form pattern (docs/console-form-pattern.md), for every dialog and form of the new console:
 * - FormField: a label with «?» right after its text, the control, one hint line under it, the details «?» opens, and
 *   the sentence about a refused value; `narrow` for a short value (GOV.UK's fixed-width inputs).
 * - FormRow: two fields side by side, lined up, with no empty cell (the kit's FieldRow).
 * - CheckField: a tick box, its text, «?» right after the text, its hint under the text; a disabled one says why.
 * - Advanced: «Impostazioni avanzate», closed; it opens by itself when a field in it is refused or invalid.
 * - Note: a line in the warning colour where the person decides, with its own «?».
 * - HelpLine: a line outside any field (a dialog's description, a list's line) with its own «?» (the classic helpLine).
 * - UnitInput: a field with its unit at its end, read with the value.
 * - useFollow: a value the form fills in and keeps following until the person types their own.
 * Fields by API path, with a save's refused values marked on them: formFields.tsx. A form puts its fields in a column
 * with FORM_STACK, as a row's fields stacked on a narrow screen and «Advanced settings» do: one rhythm, twice the room
 * between fields that a label has from its control, closer on a phone (GOV.UK: 20 px between groups there, 30 from
 * tablets up), so a phone's dialog with large text keeps its fields and hints above its footer.
 * Each is how mature settings pages do it (Stripe, Vercel, Linear; GOV.UK and Bootstrap Italia for the tone).
 */
import * as React from "react";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { Field, FieldDescription, FieldError, FieldHelp, FieldLabel, FieldRow } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { useI18n } from "@m-ai-a/ui/i18n";

/** The column of a form's fields: 4 steps apart on a phone, 6 from sm up (the kit's FieldRow stacks alike). */
export const FORM_STACK = "flex flex-col gap-4 sm:gap-6";

/** What a control needs from its field: its id, its description (hint, unit, refusal) and whether it is refused. */
export type ControlProps = { id: string; "aria-describedby"?: string; "aria-invalid"?: true };

const ids = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ") || undefined;

/** «?» and the details it opens: the button goes right after a text, the details under the field. */
/**
 * A line under a field keeps its place in the column's gap: the kit pulls a description that is second to last 4px up
 * (its form, a description just before the control), which here moved a hint closer to its field whenever the closed
 * «?» text followed it.
 */
const BELOW = "nth-last-2:mt-0";

function useDetails(id: string, label: React.ReactNode, more: React.ReactNode | undefined, helpName: string | undefined) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  if (!more) return { button: null, details: null };
  const named = helpName ?? (typeof label === "string" ? label : "");
  const detailsId = `${id}-more`;
  return {
    button: (
      <FieldHelp
        label={named ? t("More about {0}", named) : t("More about this")}
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen((o) => !o)}
        // Its room is the end padding of the text's last line: it never goes to a line alone.
        className="-ms-5"
      />
    ),
    details: (
      // Over a tick box's label on a touch screen (touch-option): read, not pressed.
      <FieldDescription id={detailsId} hidden={!open} className={`relative ${BELOW}`}>
        {more}
      </FieldDescription>
    ),
  };
}

/**
 * A label and its «?» right after the label's last word, on the same line whatever the width. The «?» is outside the
 * label, so the control is named by the label's text alone. `option`: a tick box's text (regular weight).
 */
function Head({ id, label, help, variant = "default" }: { id: string; label: React.ReactNode; help: React.ReactNode; variant?: "default" | "option" }) {
  return (
    // A tick box's text sets its own line (not the field's larger one, which put the text below the box's middle).
    <div data-slot="field-head" className={variant === "option" ? "text-sm leading-snug" : undefined}>
      <FieldLabel htmlFor={id} variant={variant} className="inline">
        <span className={help ? "pe-6.5" : undefined}>{label}</span>
      </FieldLabel>
      {help}
    </div>
  );
}

export interface FormFieldProps {
  /** The control's id (its label points to it). */
  id: string;
  label: React.ReactNode;
  /** One short line under the control, read as its description. Never the placeholder's words again. */
  hint?: React.ReactNode;
  /** The rest, behind «?» right after the label. */
  more?: React.ReactNode;
  /** «?»'s name when the label is not a plain text. */
  helpName?: string;
  /** The sentence about a refused value. */
  error?: React.ReactNode;
  /** A short value (a number of days, a code): the field only as wide as such a value needs. */
  narrow?: boolean;
  /** More ids the control is described by (a note above it). */
  describedBy?: string;
  className?: string;
  /** The control, given its id and description: one element. */
  children: (p: ControlProps) => React.ReactNode;
}

export function FormField({ id, label, hint, more, helpName, error, narrow, describedBy, className, children }: FormFieldProps) {
  const { button, details } = useDetails(id, label, more, helpName);
  const described = ids(describedBy, hint ? `${id}-hint` : null, error ? `${id}-error` : null);
  return (
    <Field data-invalid={error ? true : undefined} className={[narrow ? "max-w-2xs" : "", className ?? ""].join(" ").trim() || undefined}>
      <Head id={id} label={label} help={button} />
      {children({ id, ...(described ? { "aria-describedby": described } : {}), ...(error ? { "aria-invalid": true as const } : {}) })}
      {/* Nothing shown under the field (no hint, «?» closed, no refusal): no line, so no gap under the control. */}
      <div data-slot="field-below" className="flex flex-col gap-1.5 [&:not(:has(>:not([hidden])))]:hidden">
        {hint ? <FieldDescription id={`${id}-hint`} className={BELOW}>{hint}</FieldDescription> : null}
        {details}
        {/* Read with the field when it takes focus; the form's own notice announces the refusal. */}
        {error ? (
          <FieldError id={`${id}-error`} role={undefined}>
            {error}
          </FieldError>
        ) : null}
      </div>
    </Field>
  );
}

/**
 * Two fields side by side, at most two; an absent one (null, false) leaves no empty cell: the other takes the row.
 * `whole`: what the row's first select must show uncut (its choices' names): when one would be cut at half the row's
 * width, the two fields go one under the other, each across the row, as on a narrow screen.
 */
export function FormRow({ children, whole }: { children: React.ReactNode; whole?: readonly string[] }) {
  const fields = React.Children.toArray(children);
  if (fields.length > 2 && import.meta.env.DEV) throw new Error("FormRow holds at most two fields: a third leaves an empty cell on a narrower screen.");
  const box = React.useRef<HTMLDivElement>(null);
  const fits = useFitsHalf(box, whole);
  return <div ref={box}>{fits ? <FieldRow>{fields}</FieldRow> : <div className={FORM_STACK}>{fields}</div>}</div>;
}

/**
 * Whether each of `texts` fits in the first select of `box` at half its width, measured with the select's own font.
 * The row's columns are the kit's FieldRow: two from 28rem of its own width, 1rem apart. Where nothing can be
 * measured (no layout, no canvas), it fits.
 */
function useFitsHalf(box: React.RefObject<HTMLDivElement | null>, texts: readonly string[] | undefined): boolean {
  const [fits, setFits] = React.useState(true);
  const key = texts?.join("\n") ?? "";
  React.useLayoutEffect(() => {
    const row = box.current;
    const context = key && row && typeof ResizeObserver !== "undefined" ? document.createElement("canvas").getContext?.("2d") : null;
    if (!row || !context) return setFits(true);
    const measure = () => {
      const select = row.querySelector("select");
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      if (!select || row.clientWidth < 28 * rem) return setFits(true);
      const style = getComputedStyle(select);
      const sides = ["paddingInlineStart", "paddingInlineEnd", "borderInlineStartWidth", "borderInlineEndWidth"] as const;
      const room = (row.clientWidth - rem) / 2 - sides.reduce((sum, side) => sum + (parseFloat(style[side]) || 0), 0);
      // The select's own font, whole (the theme's stack): its computed shorthand.
      context.font = style.font;
      setFits(key.split("\n").every((text) => context.measureText(text).width <= room));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(row);
    return () => watch.disconnect();
  }, [box, key]);
  return fits;
}

export interface CheckFieldProps {
  id: string;
  label: React.ReactNode;
  hint?: React.ReactNode;
  more?: React.ReactNode;
  helpName?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Why it cannot be changed, next to it (rule 7). */
  reason?: React.ReactNode;
}

/** A tick box, its text, «?» right after the text, and its hint under the text (not under the box). */
export function CheckField({ id, label, hint, more, helpName, checked, onChange, disabled, reason }: CheckFieldProps) {
  const { button, details } = useDetails(id, label, more, helpName);
  return (
    <Field orientation="horizontal" data-disabled={disabled ? true : undefined} className="items-start">
      {/* The box centred on the text's first line, whatever the text size: a line of the text's own height. */}
      <span className="flex h-[1lh] shrink-0 items-center text-sm leading-snug">
        <Checkbox
          id={id}
          checked={checked}
          disabled={disabled}
          onCheckedChange={(v) => onChange(v === true)}
          aria-describedby={ids(hint ? `${id}-hint` : null, reason ? `${id}-reason` : null)}
        />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Head id={id} label={label} help={button} variant="option" />
        {hint ? <FieldDescription id={`${id}-hint`} className={BELOW}>{hint}</FieldDescription> : null}
        {reason ? <FieldDescription id={`${id}-reason`} className={BELOW}>{reason}</FieldDescription> : null}
        {details}
      </div>
    </Field>
  );
}

/**
 * «Impostazioni avanzate», closed: settings with a good default, rare options, legal or technical details. It opens
 * when a field in it is refused (so it can be read and focused) and when one is invalid on submit (so the browser can
 * point at it). Vercel's folded build settings, Stripe's «More options».
 */
export function Advanced({ refused = false, children }: { refused?: boolean; children: React.ReactNode }) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(refused);
  // Opened in the render the refusal arrives in, before the form moves the focus into it.
  const [was, setWas] = React.useState(refused);
  if (refused !== was) {
    setWas(refused);
    if (refused) setOpen(true);
  }
  const box = React.useRef<HTMLDetailsElement>(null);
  // Opened by the person (a click, Enter or Space on the toggle): in a dialog whose toggle sits just above the footer
  // (a phone, an iPad upright) the settings opened under the footer and only the chevron moved. The first one is
  // brought into view; the focus stays on the toggle (Stripe's «More options», Material's expansion panels).
  const asked = React.useRef(false);
  const toggled = (el: HTMLDetailsElement) => {
    setOpen(el.open);
    if (!el.open || !asked.current) return;
    asked.current = false;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.querySelector<HTMLElement>(":scope > div > *")?.scrollIntoView?.({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
  };
  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    // The browser's check runs before React's events: open at once, or it has nothing to point at.
    const invalid = () => {
      el.open = true;
      setOpen(true);
    };
    el.addEventListener("invalid", invalid, true);
    return () => el.removeEventListener("invalid", invalid, true);
  }, []);
  return (
    <details ref={box} data-slot="advanced" open={open} onToggle={(e) => toggled(e.currentTarget)} className="group/advanced">
      <summary
        onClick={() => {
          asked.current = true;
        }}
        // As tall as a finger needs by itself: at a window's foot the actions that stay in view cover what is just under it.
        className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-md text-sm font-medium text-primary outline-none focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50 pointer-coarse:min-h-(--target-touch) [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-4 transition-transform group-open/advanced:rotate-90" />
        {t("Advanced settings")}
      </summary>
      <div className={`mt-4 sm:mt-6 ${FORM_STACK}`}>{children}</div>
    </details>
  );
}

/** A line that must be seen where the person decides, in the warning colour (rule 6), with an optional «?». */
export function Note({ id, children, more, helpName }: { id: string; children: React.ReactNode; more?: React.ReactNode; helpName?: string }) {
  const { button, details } = useDetails(id, children, more, helpName);
  return (
    <Alert variant="warning" role="note" data-slot="note">
      <AlertTriangle aria-hidden="true" />
      <AlertDescription>
        <p id={id}>
          <span className={button ? "pe-6.5" : undefined}>{children}</span>
          {button}
        </p>
        {details}
      </AlertDescription>
    </Alert>
  );
}

/**
 * One line of text with «?» right after its last word, and what «?» opens under it (docs/console-texts.md rules 2 and
 * 3): a dialog's one-line description, or the line of a list, while how it works waits behind «?» (GOV.UK's details,
 * GitHub's "Learn more"). Not in a form: a field's «?» goes after its label (FormField). `line` renders the line: a
 * dialog passes DialogDescription, so the dialog is still described by that line alone.
 */
export function HelpLine({
  id,
  more,
  helpName,
  line: Text = FieldDescription,
  children,
}: {
  id: string;
  more?: React.ReactNode;
  /** «?»'s name («More about {0}»); without it, «More about this». */
  helpName?: string;
  line?: React.ComponentType<{ id?: string; children?: React.ReactNode }>;
  children: React.ReactNode;
}) {
  const { button, details } = useDetails(id, "", more, helpName);
  return (
    <>
      <Text id={id}>
        <span className={button ? "pe-6.5" : undefined}>{children}</span>
        {button}
      </Text>
      {details}
    </>
  );
}

/** A text field with its unit at its end (a currency, minutes), read with the value (rule 8). */
export function UnitInput({ unit, ...p }: React.ComponentProps<typeof Input> & { id: string; unit: React.ReactNode }) {
  const unitId = `${p.id}-unit`;
  return (
    <InputGroup unit={unit} unitId={unitId}>
      <Input {...p} aria-describedby={ids(p["aria-describedby"], unitId)} />
    </InputGroup>
  );
}

/**
 * A value the form fills in from what the product knows (a name after the model, a known price): it shows `auto` and
 * follows it while the person has not typed their own. What they type stays; a field they empty follows again from the
 * next change. `stored`: the value already saved, which is theirs and never replaced. `typed`: the value is theirs.
 */
export function useFollow(auto: string, stored?: string | null): { value: string; set: (v: string) => void; typed: boolean } {
  const [own, setOwn] = React.useState<string | null>(stored ? stored : null);
  const [last, setLast] = React.useState(auto);
  if (auto !== last) {
    setLast(auto);
    if (own !== null && own.trim() === "") setOwn(null);
  }
  return { value: own ?? auto, set: setOwn, typed: own !== null && own.trim() !== "" };
}
