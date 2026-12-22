/**
 * Small parts the Team page's forms share: the line that says what was just done, the choice of a role with what each
 * may do, and the choice of the sites a person works on (every site, or some, with a search when they are many).
 */
import * as React from "react";
import type { Role } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { FieldDescription, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { Label } from "@m-ai-a/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { useI18n, type Lang } from "@m-ai-a/ui/i18n";
import { CircleCheck } from "lucide-react";
import { ROLE_NAMES, ROLE_WORK } from "./people";

/**
 * What was just done, said once on the page and read out by screen readers (the classic console's announce). The
 * region is always there, so a change in it is announced.
 */
export function DoneLine({ text }: { text: string | null }) {
  return (
    <div role="status" className="empty:hidden">
      {text ? (
        <Alert variant="info" role="none">
          <CircleCheck aria-hidden="true" />
          <AlertDescription>{text}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

/** The roles to choose from, each with what it may do. */
export function RoleChoice({ id, roles, value, onChange, legend, hint }: { id: string; roles: readonly Role[]; value: Role; onChange: (r: Role) => void; legend: string; hint?: string }) {
  const { t } = useI18n();
  return (
    <FieldSet>
      <FieldLegend variant="label">{legend}</FieldLegend>
      {hint ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
      <RadioGroup value={value} onValueChange={(v) => onChange(v as Role)} aria-describedby={hint ? `${id}-hint` : undefined}>
        {roles.map((r) => (
          <div key={r} className="flex items-start gap-2">
            <RadioGroupItem id={`${id}-${r}`} value={r} aria-describedby={`${id}-${r}-work`} className="mt-0.5" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <Label variant="strong" htmlFor={`${id}-${r}`}>
                {t(ROLE_NAMES[r])}
              </Label>
              <span id={`${id}-${r}-work`} className="text-sm text-muted-foreground">
                {t(ROLE_WORK[r])}
              </span>
            </div>
          </div>
        ))}
      </RadioGroup>
    </FieldSet>
  );
}

/** Above this many sites, the list has a search. */
const SEARCH_FROM = 8;

const fold = (lang: Lang, s: string) => s.toLocaleLowerCase(lang).normalize("NFD").replace(/\p{M}/gu, "");

/** Every site, or only the sites ticked (null: every site). */
export function SitesChoice({
  id,
  sites,
  value,
  onChange,
  invalid,
}: {
  id: string;
  sites: readonly { id: string; name: string }[];
  value: readonly string[] | null;
  onChange: (v: string[] | null) => void;
  /** Some sites chosen and none ticked: said under the list. */
  invalid?: string | null;
}) {
  const { t, plural, lang } = useI18n();
  const [query, setQuery] = React.useState("");
  /** What was ticked before "Every site" was chosen, back if "Only these sites" is chosen again. */
  const kept = React.useRef<string[]>(value ? [...value] : []);
  const some = value !== null;
  const shown = query.trim() ? sites.filter((s) => fold(lang, s.name).includes(fold(lang, query.trim()))) : sites;
  const toggle = (siteId: string, on: boolean) => {
    const now = new Set(value ?? []);
    if (on) now.add(siteId);
    else now.delete(siteId);
    // In the sites' own order, as listed.
    onChange(sites.map((s) => s.id).filter((x) => now.has(x)));
  };
  return (
    <FieldSet>
      <FieldLegend variant="label">{t("Sites")}</FieldLegend>
      <RadioGroup
        value={some ? "some" : "all"}
        onValueChange={(v) => {
          if (v === "all") {
            kept.current = [...(value ?? [])];
            onChange(null);
          } else onChange(kept.current);
        }}
      >
        <div className="flex items-center gap-2">
          <RadioGroupItem id={`${id}-all`} value="all" />
          <Label variant="option" htmlFor={`${id}-all`}>
            {t("Every site")}
          </Label>
        </div>
        <div className="flex items-center gap-2">
          <RadioGroupItem id={`${id}-some`} value="some" />
          <Label variant="option" htmlFor={`${id}-some`}>
            {t("Only these sites")}
          </Label>
        </div>
      </RadioGroup>
      {some ? (
        <div className="flex flex-col gap-2 ps-6">
          {sites.length > SEARCH_FROM ? (
            <Input type="search" aria-label={t("Search the sites")} placeholder={t("Search the sites")} value={query} onChange={(e) => setQuery(e.target.value)} />
          ) : null}
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {plural(value.length, "{0} site chosen", "{0} sites chosen")}
          </p>
          <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto" aria-label={t("Sites")} aria-describedby={invalid ? `${id}-error` : undefined}>
            {shown.map((s) => (
              <li key={s.id} className="flex items-center gap-2 py-1">
                <Checkbox id={`${id}-site-${s.id}`} checked={value.includes(s.id)} onCheckedChange={(c) => toggle(s.id, c === true)} />
                <Label variant="option" htmlFor={`${id}-site-${s.id}`}>
                  <span dir="auto" className="wrap-anywhere">
                    {s.name}
                  </span>
                </Label>
              </li>
            ))}
            {shown.length === 0 ? <li className="text-sm text-muted-foreground">{t("No site matches this search.")}</li> : null}
          </ul>
          {invalid ? (
            <p id={`${id}-error`} className="text-sm text-destructive">
              {invalid}
            </p>
          ) : null}
        </div>
      ) : null}
    </FieldSet>
  );
}
