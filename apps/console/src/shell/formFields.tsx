/**
 * Fields named by the API path the server uses (`config.fields.title`), on the form pattern (form.tsx): a refused
 * value is marked on its own field with the console's sentence, as the classic console marks them. A form keeps the
 * refused values of a save (`refusedOf`), finds each field's label for those sentences (`labelsIn`) and moves the focus
 * to the first refused field (`focusRefused`). Generalised from the Knowledge page's forms, for every page.
 */
import * as React from "react";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Input } from "@m-ai-a/ui/components/input";
import { Textarea } from "@m-ai-a/ui/components/textarea";
import type { ErrorWords } from "./ErrorNotice";
import { FormField, UnitInput, type ControlProps } from "./form";

/** The values a save refused, by API path, each with its sentence. */
export type Refused = ReadonlyMap<string, string>;

/** The id of the control for an API path. */
export const fieldId = (form: string, path: string) => `${form}-${path.replace(/[^\w-]/g, "-")}`;

/** The refused values of an error in words. */
export const refusedOf = (words: ErrorWords | null): Refused => new Map(words?.fields.filter((f) => f.path).map((f) => [f.path, f.text]) ?? []);

/** Each control's label by its API path (its `name`), for the sentences about refused values; «?» is no part of it. */
export function labelsIn(container: HTMLElement | null): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const el of container?.querySelectorAll<HTMLInputElement>("input[name], textarea[name], select[name]") ?? []) {
    const text = el.labels?.[0]?.textContent?.trim();
    if (text && !labels[el.name]) labels[el.name] = text;
  }
  return labels;
}

/** Focuses the first control of a refused value, in the order of the form. */
export function focusRefused(container: HTMLElement | null, form: string, refused: Refused): void {
  if (!container || !refused.size) return;
  const ids = new Set([...refused.keys()].map((p) => fieldId(form, p)));
  const first = [...container.querySelectorAll<HTMLElement>("input, textarea, select")].find((el) => ids.has(el.id));
  first?.focus();
}

/** What every field by path takes: the form's name, the API path, and the pattern's parts (form.tsx FormField). */
export interface PathFieldProps {
  form: string;
  path: string;
  label: React.ReactNode;
  /** One short line under the control. Never the placeholder's words again. */
  hint?: React.ReactNode;
  /** The rest, behind «?» right after the label. */
  more?: React.ReactNode;
  helpName?: string;
  /** A short value: the field only as wide as such a value needs. */
  narrow?: boolean;
  refused?: Refused;
  className?: string;
}

function PathField({ form, path, refused, children, describedBy, ...field }: PathFieldProps & { describedBy?: string; children: (p: ControlProps) => React.ReactNode }) {
  const id = fieldId(form, path);
  return (
    <FormField id={id} error={refused?.get(path)} describedBy={describedBy} {...field}>
      {children}
    </FormField>
  );
}

type Own<T> = Omit<T, "value" | "onChange" | "className" | "form" | "id">;

/** A text field; with `unit`, the unit at its end, read with the value (rule 8). */
export function TextField({
  form,
  path,
  label,
  hint,
  more,
  helpName,
  narrow,
  refused,
  className,
  value,
  onChange,
  unit,
  "aria-describedby": describedBy,
  ...input
}: PathFieldProps & { value: string; onChange: (v: string) => void; unit?: React.ReactNode } & Own<React.ComponentProps<"input">>) {
  return (
    <PathField {...{ form, path, label, hint, more, helpName, narrow, refused, className, describedBy }}>
      {(p) =>
        unit ? (
          <UnitInput {...input} {...p} unit={unit} name={path} value={value} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <Input {...input} {...p} name={path} value={value} onChange={(e) => onChange(e.target.value)} />
        )
      }
    </PathField>
  );
}

export function AreaField({
  form,
  path,
  label,
  hint,
  more,
  helpName,
  narrow,
  refused,
  className,
  value,
  onChange,
  "aria-describedby": describedBy,
  ...area
}: PathFieldProps & { value: string; onChange: (v: string) => void } & Own<React.ComponentProps<"textarea">>) {
  return (
    <PathField {...{ form, path, label, hint, more, helpName, narrow, refused, className, describedBy }}>
      {(p) => <Textarea {...area} {...p} name={path} value={value} onChange={(e) => onChange(e.target.value)} />}
    </PathField>
  );
}

/** A choice from a list: [value, text, disabled?]. */
export function SelectField<V extends string | number>({
  form,
  path,
  label,
  hint,
  more,
  helpName,
  narrow,
  refused,
  className,
  value,
  onChange,
  options,
  "aria-describedby": describedBy,
  ...select
}: PathFieldProps & { value: V; onChange: (v: V) => void; options: readonly (readonly [V, string, boolean?])[] } & Own<React.ComponentProps<"select">>) {
  return (
    <PathField {...{ form, path, label, hint, more, helpName, narrow, refused, className, describedBy }}>
      {(p) => (
        <NativeSelect
          {...select}
          {...p}
          name={path}
          className="w-full"
          value={String(value)}
          onChange={(e) => {
            const found = options.find(([v]) => String(v) === e.target.value);
            if (found) onChange(found[0]);
          }}
        >
          {options.map(([v, text, disabled]) => (
            <NativeSelectOption key={String(v)} value={String(v)} disabled={disabled}>
              {text}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
    </PathField>
  );
}
