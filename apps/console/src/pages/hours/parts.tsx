/**
 * The parts of the operator hours form: a day's time ranges (a week day or a special day), the week, the special days
 * and what a visitor who asks for a person outside the hours gets. Each refused value is marked where it is, with its
 * sentence, by the path the server names ("hours.weekly.mon.0.to").
 */
import * as React from "react";
import { MAX_HOURS_EXCEPTIONS } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { Label } from "@m-ai-a/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { Switch } from "@m-ai-a/ui/components/switch";
import { Textarea } from "@m-ai-a/ui/components/textarea";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Copy, Plus, Search, Trash2, X } from "lucide-react";
import { isOne, languageInSentence, listOf } from "../../words";
import {
  canAddRange,
  copyMondayToWeekdays,
  DAY_KEYS,
  newKey,
  nextDate,
  nextRange,
  openingRanges,
  pastDays,
  type DayKey,
  type HoursForm,
  type RangeForm,
  type SpecialDayForm,
} from "./hoursForm";
import { clockIn, dayNames, endsAtMidnight, longDate } from "./hoursWords";

/** The sentence about a refused value at a path, if any. */
export type ErrorAt = (path: string) => string | undefined;

/** The id of the control for a path ("hours.weekly.mon.0.from" → "hours-weekly-mon-0-from"). */
export const controlId = (path: string) => path.replace(/[^\w-]/g, "-");

/** A heading for a part of the form, as the console's cards have it. */
export function PartHeader({ id, title, description, children }: { id: string; title: string; description?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <CardHeader>
      <CardTitle id={id} role="heading" aria-level={2}>
        {title}
      </CardTitle>
      {description ? <CardDescription>{description}</CardDescription> : null}
      {children}
    </CardHeader>
  );
}

/**
 * A day's time ranges: from and to, Remove, Add a range. An end at 00:00 is midnight, said beside it. Focus goes to
 * the new range's start after Add, and to the range that takes the removed one's place (or Add) after Remove.
 */
export function DayRanges({
  path,
  label,
  ranges,
  onChange,
  errorAt,
  emptyText,
}: {
  path: string;
  label: string;
  ranges: RangeForm[];
  onChange: (ranges: RangeForm[]) => void;
  errorAt: ErrorAt;
  emptyText: string;
}) {
  const { t } = useI18n();
  const box = React.useRef<HTMLDivElement>(null);
  const focusAfter = React.useRef<number | "add" | null>(null);
  React.useEffect(() => {
    const at = focusAfter.current;
    if (at === null) return;
    focusAfter.current = null;
    const target = at === "add" ? box.current?.querySelector<HTMLElement>("[data-add-range]") : box.current?.querySelector<HTMLElement>(`#${CSS.escape(controlId(`${path}.${at}.from`))}`);
    (target ?? box.current?.closest<HTMLElement>("[data-day]")?.querySelector<HTMLElement>("button, input"))?.focus();
  });
  const set = (i: number, patch: Partial<RangeForm>) => onChange(ranges.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-2">
      {ranges.map((r, i) => {
        const at = `${path}.${i}`;
        const errors = [errorAt(at), errorAt(`${at}.from`), errorAt(`${at}.to`)].filter((e): e is string => Boolean(e));
        const errorId = `${controlId(at)}-error`;
        const described = errors.length ? errorId : undefined;
        const midnightId = `${controlId(at)}-midnight`;
        return (
          <div key={i} className="flex flex-col gap-1">
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-2 sm:flex sm:flex-wrap">
              <Input
                type="time"
                id={controlId(`${at}.from`)}
                name={`${at}.from`}
                value={r.from}
                onChange={(e) => set(i, { from: e.target.value })}
                aria-label={t("{0}, range {1}: from", label, i + 1)}
                aria-invalid={errorAt(`${at}.from`) || errorAt(at) ? true : undefined}
                aria-describedby={described}
                className="min-w-0 sm:w-32"
              />
              <span aria-hidden="true" className="text-muted-foreground">
                –
              </span>
              <Input
                type="time"
                id={controlId(`${at}.to`)}
                name={`${at}.to`}
                value={r.to}
                onChange={(e) => set(i, { to: e.target.value })}
                aria-label={t("{0}, range {1}: to", label, i + 1)}
                aria-invalid={errorAt(`${at}.to`) || errorAt(at) ? true : undefined}
                aria-describedby={[endsAtMidnight(r) ? midnightId : null, described].filter(Boolean).join(" ") || undefined}
                className="min-w-0 sm:w-32"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("Remove range {0} of {1}", i + 1, label)}
                onClick={() => {
                  focusAfter.current = i < ranges.length - 1 ? i : i > 0 ? i - 1 : "add";
                  onChange(ranges.filter((_, j) => j !== i));
                }}
              >
                <X aria-hidden="true" />
              </Button>
              {endsAtMidnight(r) ? (
                <span id={midnightId} className="col-span-4 text-sm text-muted-foreground sm:col-span-1">
                  {t("until midnight")}
                </span>
              ) : null}
            </div>
            {errors.length ? (
              <p id={errorId} className="text-sm text-destructive">
                {[...new Set(errors)].join(" ")}
              </p>
            ) : null}
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {ranges.length ? null : <span className="text-sm text-muted-foreground">{emptyText}</span>}
        {canAddRange(ranges) ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-add-range=""
            aria-label={t("Add a range to {0}", label)}
            onClick={() => {
              focusAfter.current = ranges.length;
              onChange([...ranges, nextRange(ranges)]);
            }}
          >
            <Plus aria-hidden="true" />
            {t("Add a range")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** The time zone, with the time there now, and the week day by day; Monday's hours copied to Tuesday–Friday in one go. */
export function WeekPart({
  form,
  set,
  errorAt,
  zoneValid,
  now,
  announce,
}: {
  form: HoursForm;
  set: (patch: Partial<HoursForm>) => void;
  errorAt: ErrorAt;
  zoneValid: boolean;
  now: Date;
  announce: (text: string) => void;
}) {
  const { t, lang } = useI18n();
  const names = dayNames(lang);
  /** Each day's ranges before it was turned off in this visit: turned on again, it gets them back. */
  const before = React.useRef<Partial<Record<DayKey, RangeForm[]>>>({});
  const zones = React.useMemo(() => (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [], []);
  const zoneError = errorAt("hours.timeZone");
  const zoneId = controlId("hours.timeZone");
  const setDay = (d: DayKey, ranges: RangeForm[]) => set({ weekly: { ...form.weekly, [d]: ranges } });
  return (
    <Card>
      <PartHeader id="hours-week-title" title={t("Weekly hours")} description={t("24-hour clock. To stay open past midnight, end the day at 00:00 and start the next day at 00:00.")} />
      <CardContent>
        <div className="flex flex-col gap-6">
          {errorAt("hours.weekly") ? (
            <p role="status" className="text-sm font-medium text-destructive">
              {errorAt("hours.weekly")}
            </p>
          ) : null}
          <Field data-invalid={zoneError ? true : undefined} className="max-w-md">
            <FieldLabel htmlFor={zoneId}>{t("Time zone")}</FieldLabel>
            <Input
              id={zoneId}
              name="hours.timeZone"
              value={form.timeZone}
              onChange={(e) => set({ timeZone: e.target.value })}
              list="hours-time-zones"
              maxLength={64}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={zoneError ? true : undefined}
              aria-describedby={`${zoneId}-hint${zoneError ? ` ${zoneId}-error` : ""}`}
            />
            <datalist id="hours-time-zones">
              {zones.map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
            <FieldDescription id={`${zoneId}-hint`}>
              {zoneValid ? t("Where the hours are; changes of summer time are followed. Time there now: {0}.", clockIn(lang, now, form.timeZone.trim())) : t("Where the hours are, e.g. Europe/Rome; changes of summer time are followed.")}
            </FieldDescription>
            {zoneError ? (
              <FieldError id={`${zoneId}-error`} role={undefined}>
                {zoneError}
              </FieldError>
            ) : null}
          </Field>
          <ul className="flex flex-col divide-y divide-divider" aria-label={t("Weekly hours")}>
            {DAY_KEYS.map((d, i) => {
              const ranges = form.weekly[d];
              const switchId = `hours-open-${d}`;
              return (
                <li key={d} data-day={d} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:gap-6">
                  <div className="flex min-h-9 items-center gap-3 sm:w-44 sm:shrink-0">
                    <Switch
                      id={switchId}
                      checked={ranges.length > 0}
                      onCheckedChange={(on) => {
                        if (on) setDay(d, openingRanges(before.current[d]));
                        else {
                          before.current[d] = ranges;
                          setDay(d, []);
                        }
                      }}
                    />
                    <Label htmlFor={switchId} className="flex-1">
                      {names[i]}
                    </Label>
                  </div>
                  <div className="min-w-0 flex-1">
                    {ranges.length ? (
                      <DayRanges path={`hours.weekly.${d}`} label={names[i]!} ranges={ranges} onChange={(r) => setDay(d, r)} errorAt={errorAt} emptyText={t("Closed all day")} />
                    ) : (
                      <p className="text-sm text-muted-foreground sm:pt-2">{t("Closed all day")}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                set(copyMondayToWeekdays(form));
                announce(t("Monday's hours copied to Tuesday–Friday."));
              }}
            >
              <Copy aria-hidden="true" />
              {t("Copy Monday's hours to Tuesday–Friday")}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Holidays and days with other hours: the date, every year or once, the ranges (none: closed all day) and a note for
 * the team. Each says when it next falls; days whose date has passed are said so, and can be removed together. With
 * many days, a search narrows the list.
 */
export function SpecialDaysPart({
  form,
  set,
  errorAt,
  today,
  announce,
  filter,
  setFilter,
}: {
  form: HoursForm;
  set: (patch: Partial<HoursForm>) => void;
  errorAt: ErrorAt;
  today: string;
  announce: (text: string) => void;
  filter: string;
  setFilter: (v: string) => void;
}) {
  const { t, lang } = useI18n();
  const addButton = React.useRef<HTMLButtonElement>(null);
  const list = React.useRef<HTMLUListElement>(null);
  const focusDate = React.useRef<string | null>(null);
  React.useEffect(() => {
    const key = focusDate.current;
    if (!key) return;
    focusDate.current = null;
    list.current?.querySelector<HTMLInputElement>(`[data-special="${key}"] input[type=date]`)?.focus();
  });
  const days = form.exceptions;
  const past = pastDays(form, today);
  const needle = filter.trim().toLocaleLowerCase(lang);
  const shown = days.map((e, i) => ({ e, i })).filter(({ e }) => !needle || e.note.toLocaleLowerCase(lang).includes(needle) || e.date.includes(needle) || (nextDate(e, today) ? longDate(lang, nextDate(e, today)!).toLocaleLowerCase(lang).includes(needle) : false));
  const setDay = (i: number, patch: Partial<SpecialDayForm>) => set({ exceptions: days.map((e, j) => (j === i ? { ...e, ...patch } : e)) });
  return (
    <Card>
      <PartHeader
        id="hours-special-title"
        title={t("Special days")}
        description={t("Holidays and days with other hours. A day without ranges is closed. A date of one year wins over the same day every year.")}
      />
      <CardContent>
        <div className="flex flex-col gap-4">
          {days.length > 8 ? (
            <InputGroup icon={<Search />} className="max-w-md">
              <Input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={t("Find a special day")} placeholder={t("Find by note or date")} />
            </InputGroup>
          ) : null}
          {past.length ? (
            <div className="flex flex-col items-start gap-2 rounded-lg bg-muted px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
              <p>{isOne(lang, past.length) ? t("1 special day has passed and no longer applies.") : t("{0} special days have passed and no longer apply.", past.length)}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  set({ exceptions: days.filter((e) => !past.includes(e)) });
                  announce(isOne(lang, past.length) ? t("1 past day removed. Save to confirm.") : t("{0} past days removed. Save to confirm.", past.length));
                  addButton.current?.focus();
                }}
              >
                {t("Remove the past days")}
              </Button>
            </div>
          ) : null}
          {days.length === 0 ? <p className="text-sm text-muted-foreground">{t("No special days.")}</p> : null}
          {days.length > 0 && shown.length === 0 ? <p className="text-sm text-muted-foreground">{t("No special day matches.")}</p> : null}
          {shown.length ? (
            <ul ref={list} className="flex flex-col gap-3" aria-label={t("Special days")}>
              {shown.map(({ e, i }) => (
                <SpecialDay
                  key={e.key}
                  day={e}
                  index={i}
                  today={today}
                  errorAt={errorAt}
                  onChange={(patch) => setDay(i, patch)}
                  onRemove={() => {
                    set({ exceptions: days.filter((_, j) => j !== i) });
                    announce(t("Special day removed. Save to confirm."));
                    addButton.current?.focus();
                  }}
                />
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            {days.length < MAX_HOURS_EXCEPTIONS ? (
              <Button
                ref={addButton}
                type="button"
                variant="outline"
                onClick={() => {
                  const key = newKey();
                  focusDate.current = key;
                  setFilter("");
                  set({ exceptions: [...days, { key, date: "", yearly: false, ranges: [], note: "" }] });
                }}
              >
                <Plus aria-hidden="true" />
                {t("Add a special day")}
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">{t("At most {0} special days.", MAX_HOURS_EXCEPTIONS)}</p>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function SpecialDay({
  day: e,
  index: i,
  today,
  errorAt,
  onChange,
  onRemove,
}: {
  day: SpecialDayForm;
  index: number;
  today: string;
  errorAt: ErrorAt;
  onChange: (patch: Partial<SpecialDayForm>) => void;
  onRemove: () => void;
}) {
  const { t, lang } = useI18n();
  const path = `hours.exceptions.${i}`;
  const next = nextDate(e, today);
  const label = e.note.trim() ? t("Special day {0} ({1})", i + 1, e.note.trim()) : t("Special day {0}", i + 1);
  const dateId = controlId(`${path}.date`);
  const dateError = errorAt(`${path}.date`);
  const noteId = controlId(`${path}.note`);
  const noteError = errorAt(`${path}.note`);
  const when = !next
    ? null
    : e.yearly
      ? t("Every year. Next: {0}.", longDate(lang, next))
      : next < today
        ? t("{0}: has passed, no longer applies.", longDate(lang, next))
        : longDate(lang, next);
  return (
    <li data-special={e.key} className="flex flex-col gap-4 rounded-lg border p-4">
      <div className="flex flex-col gap-4 md:flex-row md:items-start">
        <Field data-invalid={dateError ? true : undefined} className="md:w-56 md:shrink-0">
          <FieldLabel htmlFor={dateId}>{t("Date")}</FieldLabel>
          <Input
            type="date"
            id={dateId}
            name={`${path}.date`}
            value={e.date}
            onChange={(ev) => onChange({ date: ev.target.value })}
            aria-invalid={dateError ? true : undefined}
            aria-describedby={[when ? `${dateId}-when` : null, dateError ? `${dateId}-error` : null].filter(Boolean).join(" ") || undefined}
          />
          {when ? <FieldDescription id={`${dateId}-when`}>{when}</FieldDescription> : null}
          {dateError ? (
            <FieldError id={`${dateId}-error`} role={undefined}>
              {dateError}
            </FieldError>
          ) : null}
          <div className="flex min-h-9 items-center gap-2">
            <Checkbox id={`${dateId}-yearly`} checked={e.yearly} onCheckedChange={(v) => onChange({ yearly: v === true })} />
            <Label variant="option" htmlFor={`${dateId}-yearly`}>
              {t("Every year")}
            </Label>
          </div>
        </Field>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="text-sm font-medium">{t("Hours on this day")}</p>
          <DayRanges path={`${path}.ranges`} label={label} ranges={e.ranges} onChange={(ranges) => onChange({ ranges })} errorAt={errorAt} emptyText={t("Closed all day")} />
        </div>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Field data-invalid={noteError ? true : undefined} className="min-w-0 flex-1">
          <FieldLabel htmlFor={noteId}>{t("Note for the team")}</FieldLabel>
          <Input
            id={noteId}
            name={`${path}.note`}
            value={e.note}
            maxLength={100}
            dir="auto"
            placeholder={t("e.g. Christmas")}
            onChange={(ev) => onChange({ note: ev.target.value })}
            aria-invalid={noteError ? true : undefined}
            aria-describedby={noteError ? `${noteId}-error` : undefined}
          />
          {noteError ? (
            <FieldError id={`${noteId}-error`} role={undefined}>
              {noteError}
            </FieldError>
          ) : null}
        </Field>
        <Button type="button" variant="ghost" onClick={onRemove} aria-label={t("Remove {0}", label)}>
          <Trash2 aria-hidden="true" />
          {t("Remove the day")}
        </Button>
      </div>
    </li>
  );
}

/** What a visitor who asks for a person outside the hours gets: the contacts, or the request is recorded for later. */
export function OutsidePart({ form, set, errorAt }: { form: HoursForm; set: (patch: Partial<HoursForm>) => void; errorAt: ErrorAt }) {
  const { t, lang } = useI18n();
  const messageId = controlId("hours.message");
  const messageError = errorAt("hours.message");
  const others = Object.keys(form.messages ?? {});
  const options = [
    ["contact", t("Show the contacts"), t("Nothing reaches the team. The visitor reads that nobody is available now, when the team is back, and the office's contacts.")],
    ["message", t("Record the request"), t("The request waits in the Inbox, marked as left outside hours. The visitor reads when the team will reply.")],
  ] as const;
  return (
    <Card>
      <PartHeader id="hours-outside-title" title={t("When a visitor asks for a person outside these hours")} />
      <CardContent>
        <div className="flex flex-col gap-5">
          <RadioGroup value={form.outsideHours} onValueChange={(v) => set({ outsideHours: v as HoursForm["outsideHours"] })} aria-labelledby="hours-outside-title">
            {options.map(([value, title, hint]) => (
              <div key={value} className="flex items-start gap-3">
                <RadioGroupItem id={`hours-outside-${value}`} value={value} aria-describedby={`hours-outside-${value}-hint`} className="mt-0.5" />
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`hours-outside-${value}`}>{title}</Label>
                  <p id={`hours-outside-${value}-hint`} className="text-sm text-muted-foreground">
                    {hint}
                  </p>
                </div>
              </div>
            ))}
          </RadioGroup>
          {form.outsideHours === "contact" ? (
            <Field data-invalid={messageError ? true : undefined}>
              <FieldLabel htmlFor={messageId}>{t("Message outside hours")}</FieldLabel>
              <Textarea
                id={messageId}
                name="hours.message"
                rows={3}
                maxLength={1000}
                dir="auto"
                value={form.message}
                onChange={(e) => set({ message: e.target.value })}
                aria-invalid={messageError ? true : undefined}
                aria-describedby={`${messageId}-hint${messageError ? ` ${messageId}-error` : ""}`}
              />
              <FieldDescription id={`${messageId}-hint`}>
                {t("Optional. Empty: a built-in text in the visitor's language, saying that nobody is available now and when the team is back. The contacts of the assistant's handoff settings follow it.")}
                {others.length ? ` ${t("Versions in {0}, set through the API, are kept as they are.", listOf(lang, others.map((c) => languageInSentence(lang, c))))}` : ""}
              </FieldDescription>
              {messageError ? (
                <FieldError id={`${messageId}-error`} role={undefined}>
                  {messageError}
                </FieldError>
              ) : null}
            </Field>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
