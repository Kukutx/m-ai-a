/**
 * The assistant form's own controls: a choice ticked on or off with its hint, a setting switched on or off, and a list
 * of items to tick (sources, actions, MCP servers, playbooks) with a search box once it is long. The whole line is the
 * target, at least 44 px high on a phone.
 */
import * as React from "react";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { FieldError, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { Switch } from "@m-ai-a/ui/components/switch";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Search } from "lucide-react";
import { fieldId, type Refused } from "../../shell/formFields";

export const FORM = "assistant";

/** A choice ticked on or off; the hint is read with it. */
export function CheckField({
  path,
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  path: string;
  label: React.ReactNode;
  hint?: React.ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const id = fieldId(FORM, path);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex min-h-11 items-start gap-3 py-2.5 text-sm leading-snug sm:min-h-0 sm:py-0">
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={(v) => onChange(v === true)}
          disabled={disabled}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className="mt-0.5"
        />
        <span>{label}</span>
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="ms-7 text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** A part of the assistant switched on or off (official websites, law texts, human handoff): its name, a line about it, the switch. */
export function SwitchField({
  path,
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  path: string;
  label: string;
  hint?: React.ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const id = fieldId(FORM, path);
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border bg-card p-4">
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={id} className="flex min-h-11 items-center font-medium text-heading sm:min-h-0">
          {label}
        </label>
        {hint ? (
          <p id={`${id}-hint`} className="text-sm text-muted-foreground">
            {hint}
          </p>
        ) : null}
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="mt-3 sm:mt-0.5"
      />
    </div>
  );
}

export interface Item {
  id: string;
  name: string;
  /** A technical name beside it (an action's or playbook's name). */
  code?: string;
  /** Short facts in badges: "disabled", "asks first". */
  badges?: readonly { text: string; tone?: "neutral" | "warning" | "destructive" }[];
  /** A line under it (an MCP server's tools in use). */
  note?: string;
}

/** The longest list shown without a search box. */
const SEARCH_FROM = 8;

/**
 * Items to tick. Ids ticked that the list does not show (attached since it was read) stay ticked and are sent back.
 * The refusal of the list (an item deleted meanwhile) is shown under it.
 */
export function ItemChecks({
  path,
  legend,
  items,
  value,
  onChange,
  empty,
  refused,
  disabled,
  children,
}: {
  path: string;
  legend: string;
  items: readonly Item[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
  empty: React.ReactNode;
  refused?: Refused;
  disabled?: boolean;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  const [q, setQ] = React.useState("");
  const id = fieldId(FORM, path);
  const error = refused?.get(path);
  const words = q.trim().toLocaleLowerCase();
  const shown = words ? items.filter((x) => `${x.name} ${x.code ?? ""}`.toLocaleLowerCase().includes(words)) : items;
  const ticked = new Set(value);
  const toggle = (itemId: string, on: boolean) => onChange(on ? [...value.filter((v) => v !== itemId), itemId] : value.filter((v) => v !== itemId));
  return (
    <FieldSet data-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}>
      <FieldLegend variant="label">{legend}</FieldLegend>
      {items.length > SEARCH_FROM ? (
        <InputGroup icon={<Search />} className="w-full sm:w-72">
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("Search in {0}", legend)} />
        </InputGroup>
      ) : null}
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t("Nothing matches.")}
        </p>
      ) : (
        <ul className="flex flex-col gap-1 sm:gap-2">
          {shown.map((x) => {
            const boxId = `${id}-${x.id}`;
            return (
              <li key={x.id}>
                <label htmlFor={boxId} className="flex min-h-11 items-start gap-3 py-2.5 text-sm leading-snug sm:min-h-0 sm:py-0">
                  <Checkbox
                    id={boxId}
                    checked={ticked.has(x.id)}
                    onCheckedChange={(v) => toggle(x.id, v === true)}
                    disabled={disabled}
                    aria-invalid={error ? true : undefined}
                    className="mt-0.5"
                  />
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="break-words" dir="auto" data-item-name="">
                      {x.name}
                    </span>
                    {x.code ? <code className="font-mono text-xs text-muted-foreground">{x.code}</code> : null}
                    {x.badges?.map((b) => (
                      <Badge key={b.text} variant={b.tone ?? "neutral"}>
                        {b.text}
                      </Badge>
                    ))}
                    {x.note ? <span className="basis-full text-muted-foreground">{x.note}</span> : null}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {children}
      {error ? (
        <FieldError id={`${id}-error`} role={undefined}>
          {error}
        </FieldError>
      ) : null}
    </FieldSet>
  );
}
