/**
 * A group of visitor texts with its languages (the classic console's language bar, lib/languages.js): a tab for the
 * main texts, one per language that has its own version (with how many main texts it still lacks), and "Add a
 * language" with the languages the chat has an interface for that are not used yet. A version's tab ends with "Remove
 * this language". The page keeps the texts and which languages have a version; this draws them.
 *
 * Every tab's fields stay in the page while another is shown, so the browser's own checks see them: a value it refuses
 * on a hidden tab shows that tab, and `reveal` does the same for a field the server refused.
 */
import * as React from "react";
import type { AdminDefaults } from "@m-ai-a/protocol";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@m-ai-a/ui/components/tabs";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Plus, TriangleAlert } from "lucide-react";
import { languageName } from "./installation";
import { languagesToAdd } from "./versions";

const MAIN = "main";

export interface LanguageTabsProps {
  /** The group's name ("Texts visitors read"). */
  legend: string;
  installation: AdminDefaults | null | undefined;
  /** The language of the main texts, or null when it follows the visitor (the tab then reads "Main texts"). */
  mainLanguage: string | null;
  /** The languages that have a version, in tab order. */
  codes: readonly string[];
  /** The main texts' fields. */
  main: React.ReactNode;
  /** A version's fields. */
  version: (code: string) => React.ReactNode;
  /** How many main texts a version still lacks. */
  missing: (code: string) => number;
  onAdd: (code: string) => void;
  onRemove: (code: string) => void;
  /** Why no version can be added yet, or null when one can (the reason is said instead of the list). */
  addBlocked?: string | null;
  /** Shown tab, for a page that shows a refused field (see `useLanguageTabs`). */
  tab: string;
  onTab: (tab: string) => void;
  /** Off when the person may not change the texts. */
  readOnly?: boolean;
}

/** The shown tab, and `reveal(element)`: shows the tab that holds an element (a refused field) and focuses it. */
export function useLanguageTabs() {
  const [tab, setTab] = React.useState(MAIN);
  const reveal = React.useCallback((el: HTMLElement | null) => {
    const panel = el?.closest<HTMLElement>("[data-language-tab]");
    if (!el || !panel) return;
    setTab(panel.dataset.languageTab!);
    requestAnimationFrame(() => el.focus());
  }, []);
  return { tab, onTab: setTab, reveal };
}

export function LanguageTabs(props: LanguageTabsProps) {
  const { legend, installation, mainLanguage, codes, main, version, missing, onAdd, onRemove, addBlocked = null, tab, onTab, readOnly = false } = props;
  const { t, plural, lang } = useI18n();
  const [removing, setRemoving] = React.useState<string | null>(null);
  const tabs = React.useRef<HTMLDivElement>(null);
  const shown = tab === MAIN || codes.includes(tab) ? tab : MAIN;
  const left = languagesToAdd(installation, codes, mainLanguage, lang);
  // The language just added: once the menu has closed, the focus goes to its first field (not back to the button).
  const added = React.useRef<string | null>(null);
  // A form's check fires on every refused field in order, then the browser points at the first: only that one's tab shows.
  const checking = React.useRef(false);
  // A language just removed: the button that opened the question is gone with it.
  const removedNow = React.useRef(false);
  const focusIn = (key: string, selector: string) => tabs.current?.querySelector<HTMLElement>(`[data-language-tab="${CSS.escape(key)}"] ${selector}`)?.focus();

  const add = (code: string) => {
    added.current = code;
    onAdd(code);
    onTab(code);
  };

  return (
    <fieldset
      className="flex min-w-0 flex-col gap-3 rounded-xl border p-4"
      // A value the browser refuses on a hidden tab: that tab is shown, so the browser can point at it.
      onInvalidCapture={(e) => {
        if (checking.current) return;
        checking.current = true;
        setTimeout(() => (checking.current = false));
        const panel = (e.target as HTMLElement).closest<HTMLElement>("[data-language-tab]");
        if (panel && panel.dataset.languageTab !== shown) onTab(panel.dataset.languageTab!);
      }}
    >
      <legend className="px-1 font-semibold text-heading">{legend}</legend>
      <Tabs value={shown} onValueChange={onTab} ref={tabs}>
        <div className="flex flex-wrap items-center gap-2">
          <TabsList aria-label={t("Languages of these texts")}>
            <TabsTrigger value={MAIN} title={t("Main texts")} data-main-tab="">
              {mainLanguage ? languageName(mainLanguage, installation) : t("Main texts")}
            </TabsTrigger>
            {codes.map((code) => {
              const n = missing(code);
              const lacking = plural(n, "{0} main text not yet in this language", "{0} main texts not yet in this language");
              return (
                <TabsTrigger key={code} value={code} title={n ? lacking : undefined}>
                  <span lang={code}>{languageName(code, installation)}</span>
                  {n ? (
                    <>
                      <Badge variant="warning" aria-hidden="true">
                        {n}
                      </Badge>
                      <span className="sr-only">, {lacking}</span>
                    </>
                  ) : null}
                </TabsTrigger>
              );
            })}
          </TabsList>
          {readOnly ? null : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm">
                  <Plus aria-hidden="true" />
                  {t("Add a language")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                onCloseAutoFocus={(e) => {
                  const code = added.current;
                  if (!code) return;
                  added.current = null;
                  e.preventDefault();
                  focusIn(code, ":is(input, textarea, select)");
                }}
              >
                {addBlocked ? (
                  <DropdownMenuLabel className="max-w-72">{addBlocked}</DropdownMenuLabel>
                ) : left.length ? (
                  <>
                    <DropdownMenuLabel>{t("Add the texts in:")}</DropdownMenuLabel>
                    {/* By the name the person reads ("Albanese"), then its own ("Shqip"). */}
                    {left.map((l) => (
                      <DropdownMenuItem key={l.code} onSelect={() => add(l.code)}>
                        {l.local ? (
                          <>
                            {l.local}{" "}
                            <span lang={l.code} className="text-muted-foreground">
                              {l.name}
                            </span>
                          </>
                        ) : (
                          <span lang={l.code}>{l.name}</span>
                        )}
                      </DropdownMenuItem>
                    ))}
                  </>
                ) : (
                  <DropdownMenuLabel className="max-w-72">{t("Every language the chat has an interface for already has texts here.")}</DropdownMenuLabel>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {t("Visitors whose language has its own texts read them; everyone else reads the main texts.")}
          {/* What the number on a tab counts, said on screen (its tooltip is not there on a touch screen). */}
          {codes.some((code) => missing(code) > 0) ? ` ${t("The number beside a language counts the main texts not yet written in it: there its visitors read the main text.")}` : null}
        </p>
        <TabsContent value={MAIN} forceMount hidden={shown !== MAIN} data-language-tab={MAIN}>
          {main}
        </TabsContent>
        {codes.map((code) => (
          <TabsContent key={code} value={code} forceMount hidden={shown !== code} data-language-tab={code}>
            {version(code)}
            {readOnly ? null : (
              <div>
                <Button variant="outline" size="sm" onClick={() => setRemoving(code)}>
                  {t("Remove this language")}
                </Button>
              </div>
            )}
          </TabsContent>
        ))}
      </Tabs>
      {removing ? (
        <Dialog open onOpenChange={(open) => open || setRemoving(null)}>
          <DialogContent
            showCloseButton={false}
            onCloseAutoFocus={(e) => {
              // The button that opened it is gone with its language: the main texts' tab takes the focus.
              if (!removedNow.current) return;
              removedNow.current = false;
              e.preventDefault();
              tabs.current?.querySelector<HTMLElement>("[data-main-tab]")?.focus();
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("Please confirm")}</DialogTitle>
              <DialogDescription>{t("Remove the texts in {0}? They are deleted when you save.", languageName(removing, installation))}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setRemoving(null)} autoFocus>
                {t("Cancel")}
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  removedNow.current = true;
                  onRemove(removing);
                  setRemoving(null);
                  onTab(MAIN);
                }}
              >
                {t("Remove")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </fieldset>
  );
}

/**
 * Notes shown above a form's Save button while they apply: things to check, not mistakes (saving still works). The
 * page gives the Save button `aria-describedby={id}` while there are lines, so a screen reader reads them with it.
 */
export function SaveNotes({ id, lines }: { id: string; lines: readonly string[] }) {
  const { t } = useI18n();
  if (!lines.length) return null;
  return (
    <Alert id={id}>
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>{t("Before saving, check:")}</AlertTitle>
      <AlertDescription>
        <ul className="list-disc ps-5">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
