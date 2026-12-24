/**
 * Where a conversation comes from (1.0.51): its site (widget) and assistant by name, and the filters by site and
 * assistant of Conversations and Insights, as the classic console's lib/sites.js, in the toolbar the two pages share.
 * People limited to some sites get only those from the server; roles that cannot read the configuration get no names
 * and no filters.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { Assistant, Widget } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { IconButton } from "@m-ai-a/ui/components/icon-button";
import { Label } from "@m-ai-a/ui/components/label";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ListFilter, X } from "lucide-react";
import { formats } from "./format";
import { api } from "./session/api";
import { coming, useOnce } from "./session/held";
import { useQueryKey, useSession } from "./session/session";

export interface Sources {
  widgets: readonly { id: string; name: string }[];
  assistants: readonly { id: string; name: string }[];
  siteName: ReadonlyMap<string, string>;
  assistantName: ReadonlyMap<string, string>;
  /** Still being read: the filters keep their place meanwhile. */
  loading: boolean;
  /** Could not be read: the filters keep their place, and say so. */
  failed: { widgets: boolean; assistants: boolean };
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** The sites and assistants the person may see, by name; empty while loading, when refused or when not readable. */
export function useSources(): Sources {
  const key = useQueryKey();
  const { can } = useSession();
  const readable = can("config:read");
  const widgets = useQuery({ queryKey: key("widgets"), queryFn: ({ signal }) => api<Widget[]>("/v1/admin/widgets", { signal }), enabled: readable });
  const assistants = useQuery({ queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }), enabled: readable });
  // One that fails is tried again; its filter says meanwhile that it is not there, and keeps its place.
  const loading = !useOnce(!coming(widgets) && !coming(assistants));
  return React.useMemo(() => {
    const w = [...(widgets.data ?? [])].map(({ id, name }) => ({ id, name })).sort(byName);
    const a = [...(assistants.data ?? [])].map(({ id, name }) => ({ id, name })).sort(byName);
    const names = { siteName: new Map(w.map((x) => [x.id, x.name])), assistantName: new Map(a.map((x) => [x.id, x.name])) };
    return { widgets: w, assistants: a, ...names, loading, failed: { widgets: readable && !loading && !widgets.data, assistants: readable && !loading && !assistants.data } };
  }, [widgets.data, assistants.data, readable, loading]);
}

/** "Site · Assistant" of a conversation, from the names known; empty when none is. */
export const fromText = (src: Sources, c: { widgetId: string; assistantId: string }): string =>
  [src.siteName.get(c.widgetId), src.assistantName.get(c.assistantId)].filter(Boolean).join(" · ");

/** A filter of a toolbar: a select whose first choice is «all» (no filter). */
export interface SelectFilter {
  key: string;
  label: string;
  value: string;
  /** Its choices, «all» first. */
  options: readonly (readonly [value: string, text: string])[];
  onChange: (value: string) => void;
  /** Its words on a chip, when the choice alone does not say what it filters. */
  chip?: (text: string) => string;
  /** Nothing to choose from, for now: its choices could not be read. */
  off?: boolean;
}

/** The choice in words. */
const chosen = (f: SelectFilter): string => f.options.find(([value]) => value === f.value)?.[1] ?? f.value;
const isOn = (f: SelectFilter): boolean => f.value !== f.options[0]?.[0];

/** «All», then each by name; one on that is not among them (a deleted site in a shared address) by its id. */
const choices = (all: string, list: readonly { id: string; name: string }[], on: string): (readonly [string, string])[] => [
  ["", all],
  ...list.map((x) => [x.id, x.name] as const),
  ...(on && !list.some((x) => x.id === on) ? [[on, on] as const] : []),
];

/**
 * The site and assistant filters, each only when there is more than one to choose from, or one is on (from a shared
 * address): a page never says «all» while it is filtered, and the filter can be taken off. One whose names could not be
 * read stays in its place and says so, so the toolbar and the list under it do not move.
 */
export function useSourceFilters(sources: Sources, site: string, assistant: string, onChange: (change: { site?: string; assistant?: string }) => void): SelectFilter[] {
  const { t } = useI18n();
  const filters: SelectFilter[] = [];
  if (sources.loading) return filters;
  const off = (key: string, label: string, words: string) => filters.push({ key, label, value: "", options: [["", words]], onChange: () => {}, off: true });
  if (sources.failed.widgets && !site) off("site", t("Site"), t("Sites not loaded"));
  else if (sources.widgets.length > 1 || site)
    filters.push({
      key: "site",
      label: t("Site"),
      value: site,
      options: choices(t("All sites"), sources.widgets, site),
      onChange: (id) => onChange({ site: id }),
      chip: (name) => `${t("Site")}: ${name}`,
    });
  if (sources.failed.assistants && !assistant) off("assistant", t("Assistant"), t("Assistants not loaded"));
  else if (sources.assistants.length > 1 || assistant)
    filters.push({
      key: "assistant",
      label: t("Assistant"),
      value: assistant,
      options: choices(t("All assistants"), sources.assistants, assistant),
      onChange: (id) => onChange({ assistant: id }),
      chip: (name) => `${t("Assistant")}: ${name}`,
    });
  return filters;
}

/**
 * The widths of a toolbar's selects, one for all of them. `row`: beside another one, equal parts of the row at middle
 * width and one width up to 16rem on a wide page; `alone`: the toolbar's only select keeps its own width.
 */
export const SELECT_WIDTH = {
  row: "@lg/filters:w-auto @lg/filters:min-w-40 @lg/filters:grow @lg/filters:basis-0 @4xl/filters:max-w-64 @4xl/filters:basis-56",
  alone: "@lg/filters:w-56 @lg/filters:grow-0 @lg/filters:basis-auto",
} as const;

/**
 * The toolbar of a page's filters, by the page's own width (a container query, so the side menu and the text size
 * count). `lead`: the field always in sight (Conversations' search, Insights' period). Narrow (a phone): the lead, and
 * beside it a filter button with how many are on, which opens the filters in a panel over the list, as the classic
 * console's (lib/filters.js), so nothing under them moves: each with its name above it, and «Clear filters» last once one
 * is on (useOver: Escape, a press elsewhere). Closed, the filters on are chips under the lead, each taking its filter off
 * (Material's input chips); they keep their place while the panel is open. Middle (a
 * tablet) and wide: every select in the row at one width, its name for screen readers only, since each shows what it
 * holds; `named`: seen there too, before its select, where two filters start with the same «All». A long name is cut in
 * the field and whole in the list and in the field's tooltip. `shown`: how the page shows what it lists (cards or a
 * list), which it offers beside its title where there is room: on a phone it waits in the panel, last, neither counted
 * among the filters nor a chip. `loading`: places kept for the site and the assistant while they are read, so the row
 * does not jump. `clear`: takes every one of these filters off, in one step. `children`: what is shown, under them
 * (told while the panel covers it).
 */
export function FilterBar({
  lead,
  filters,
  loading,
  named = false,
  shown,
  clear,
  children,
}: {
  lead: React.ReactNode;
  filters: readonly SelectFilter[];
  loading: boolean;
  named?: boolean;
  shown?: SelectFilter;
  clear: () => void;
  children?: React.ReactNode | ((covered: boolean) => React.ReactNode);
}) {
  const { t, lang } = useI18n();
  const bar = React.useRef<HTMLDivElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const button = React.useRef<HTMLButtonElement>(null);
  const { open, toggle } = useOver(bar, panel, button);
  // The chips as they were when the panel opened: one that came or went behind it would move the list.
  const [kept, setKept] = React.useState<readonly SelectFilter[]>([]);
  // The button stood beside the lead when the panel opened: it stays there as its number comes and once it is closed (the lead gives
  // the room), else it would go to a line of its own, pushing the panel or the list down.
  const row = React.useRef<HTMLDivElement>(null);
  const [beside, setBeside] = React.useState(false);
  const id = React.useId();
  const num = (n: number) => formats(lang).num(n);
  const on = filters.filter(isOn);
  const chips = open ? kept : on;
  const width = `w-full ${filters.length > 1 || loading ? SELECT_WIDTH.row : SELECT_WIDTH.alone}`;
  return (
    <div ref={bar} className="@container/filters relative flex flex-wrap items-center gap-x-3 gap-y-4 @lg/filters:gap-y-2">
      {/* The first row: the lead and the button, and the panel under it whatever its height; in a wide bar all in the one row. */}
      <div ref={row} className={`relative flex w-full items-center gap-x-3 gap-y-4 @lg/filters:contents ${beside ? "flex-nowrap" : "flex-wrap"}`}>
        {lead}
        {filters.length || loading ? (
          <>
            <IconButton
              ref={button}
              name={on.length ? t("Filters ({0})", num(on.length)) : t("Filters")}
              // Open, it is on the accent tone (the outline button's open state: a selected icon button in Material 3).
              variant="outline"
              size={on.length ? "default" : "icon"}
              // As tall as the search beside it, on a touch screen too, and at once as it changes between the two.
              className={`${on.length ? "h-9" : "size-9 pointer-coarse:size-(--target-touch) pointer-coarse:min-h-(--target-touch)"} @lg/filters:hidden`}
              aria-expanded={open}
              aria-controls={`${id}-filters`}
              onClick={(e) => {
                setKept(on);
                setBeside(e.currentTarget.offsetTop < (row.current?.firstElementChild?.clientHeight ?? 0));
                toggle(e);
              }}
            >
              <ListFilter aria-hidden="true" />
              {/* How many are on, beside the icon and inside the button (GitHub's «Filters 2»): information, not an alarm. */}
              {on.length ? (
                <Badge variant="tally" aria-hidden="true">
                  {num(on.length)}
                </Badge>
              ) : null}
            </IconButton>
            {/* A step out at each side, so its fields are as wide as the search and its button. */}
            <div
              ref={panel}
              id={`${id}-filters`}
              className={`${open ? "flex" : "hidden"} absolute -inset-x-3 top-full z-15 mt-2 flex-col gap-3 rounded-lg bg-popover p-3 ring-1 ring-input text-popover-foreground shadow-lg @lg/filters:contents`}
            >
              {loading ? [0, 1].map((i) => <Skeleton key={i} aria-hidden="true" className={`h-9 pointer-coarse:h-(--target-touch) ${width}`} />) : null}
              {filters.map((f) => (
                <FilterSelect key={f.key} filter={f} named={named} className={named ? SELECT_NAMED : width} />
              ))}
              {shown ? (
                <div className="sm:hidden">
                  <FilterSelect filter={shown} named className={SELECT_NAMED} />
                </div>
              ) : null}
              {open && on.length ? (
                <Button
                  type="button"
                  variant="outline"
                  className="self-start @lg/filters:hidden"
                  onClick={() => {
                    clear();
                    // It goes with the last filter: the focus stays in the panel.
                    panel.current?.querySelector("select")?.focus();
                  }}
                >
                  {t("Clear filters")}
                </Button>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
      {chips.length ? (
        // Behind the open panel, whose fields say the same, out of reach.
        <ul aria-label={t("Filters on")} aria-hidden={open || undefined} inert={open} className="flex min-w-0 basis-full flex-wrap gap-2 @lg/filters:hidden">
          {chips.map((f) => {
            const text = f.chip ? f.chip(chosen(f)) : chosen(f);
            return (
              <li key={f.key} className="max-w-full">
                <Button
                  type="button"
                  variant="field"
                  size="sm"
                  className="max-w-full"
                  aria-label={t("Remove the filter “{0}”", text)}
                  onClick={() => {
                    f.onChange(f.options[0]![0]);
                    // The chip goes: the focus goes to the filter button, not to the page's start.
                    button.current?.focus();
                  }}
                >
                  <span dir="auto" className="min-w-0 truncate">
                    {text}
                  </span>
                  <X aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {typeof children === "function" ? children(open) : children}
    </div>
  );
}

/**
 * A panel over what is under its bar, as the classic console's (lib/filters.js). `toggle` opens and closes it; opened with
 * the keyboard, its first field has the focus. It closes with Escape, which gives the focus back to the button, when the
 * focus leaves the bar, and with a press elsewhere: one on the page only closes it, so what was under the finger does not
 * open by mistake. A press that begins in the panel is not one elsewhere.
 */
function useOver(bar: React.RefObject<HTMLElement | null>, panel: React.RefObject<HTMLElement | null>, button: React.RefObject<HTMLButtonElement | null>) {
  const [open, setOpen] = React.useState(false);
  const keyboard = React.useRef(false);
  React.useEffect(() => {
    if (!open) return;
    if (keyboard.current) panel.current?.querySelector("select")?.focus();
    const inBar = (at: EventTarget | null) => at instanceof Node && Boolean(bar.current?.contains(at));
    /** Where the press under way began. */
    let began: EventTarget | null = null;
    const press = (e: Event) => void (began = e.target);
    const click = (e: MouseEvent) => {
      const from = began;
      began = null;
      if (inBar(e.target) || inBar(from)) return;
      setOpen(false);
      // A wider page has the filters in its row: there is no panel to close, and the press is what it seems.
      const over = button.current && getComputedStyle(button.current).display !== "none";
      if (!over || !(e.target instanceof Element) || !e.target.closest("main")) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const key = (e: KeyboardEvent) => {
      began = null;
      if (e.key !== "Escape") return;
      if (panel.current?.contains(document.activeElement)) button.current?.focus();
      setOpen(false);
    };
    // A press moves the focus before its click, which decides.
    const focus = (e: FocusEvent) => {
      if (!began && e.target !== document && !inBar(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key);
    document.addEventListener("focusin", focus);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key);
      document.removeEventListener("focusin", focus);
    };
  }, [open, bar, panel, button]);
  const toggle = (e: React.MouseEvent) => {
    // A key's press counts no clicks.
    keyboard.current = e.detail === 0;
    setOpen((was) => !was);
  };
  return { open, toggle };
}

/** A named filter's select in the toolbar's row: at middle width it takes the room its name leaves, on a wide page one width for all. */
const SELECT_NAMED = "w-full @lg/filters:w-auto @lg/filters:min-w-40 @lg/filters:grow @4xl/filters:w-56 @4xl/filters:grow-0";

/** One filter: its name above it in a phone's open panel; in the toolbar's row before it (`named`), or for screen readers only. */
function FilterSelect({ filter: f, named, className }: { filter: SelectFilter; named: boolean; className: string }) {
  const id = React.useId();
  return (
    <div className={`flex flex-col gap-1.5 ${named ? "@lg/filters:grow @lg/filters:basis-0 @lg/filters:flex-row @lg/filters:items-center @lg/filters:gap-2 @4xl/filters:grow-0 @4xl/filters:basis-auto" : "@lg/filters:contents"}`}>
      <Label htmlFor={id} className={named ? "@lg/filters:shrink-0" : "@lg/filters:sr-only"}>
        {f.label}
      </Label>
      <NativeSelect id={id} title={chosen(f)} value={f.value} disabled={f.off} onChange={(e) => f.onChange(e.target.value)} className={className}>
        {f.options.map(([value, text]) => (
          <NativeSelectOption key={value} value={value}>
            {text}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  );
}
