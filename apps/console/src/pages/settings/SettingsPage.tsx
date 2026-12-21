/**
 * Settings, in categories (UX note item 16): a list of categories beside one category at a time, as the editors show
 * theirs. The organisation's own (data and usage, erasing a visitor's data, the console's look, API keys) and the
 * installation's (theme and sign-in page, vendor details), each with its own Save. On a wide screen the categories are
 * links beside the settings, on a phone one choice above them. The category is in the address (#keys), so it can be
 * linked; switching keeps what was typed, and leaving the page with changes not saved asks first.
 *
 * Each form sends only the fields changed, with the revision it read when the server gives one: a colleague's save
 * is never written over silently (see useEditor and parts.tsx).
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import type { ApiKey, ConsoleThemeView, SignInPageView, TenantSettings, VendorSettingsView } from "@m-ai-a/protocol";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { LoadError } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { useUnsavedGuard } from "../../shell/unsaved";
import { ApiKeys } from "./ApiKeys";
import { ConsoleLook } from "./ConsoleLook";
import { DataUsage } from "./DataUsage";
import { EraseData } from "./EraseData";
import { ThemeSignIn } from "./ThemeSignIn";
import { Vendor } from "./Vendor";

type Group = "organization" | "installation";

interface Category {
  id: string;
  group: Group;
  title: string;
  intro: string;
}

/** The categories, in the order of the list: the organisation's first, then the whole installation's. */
export const CATEGORIES: readonly Category[] = [
  { id: "data", group: "organization", title: msg("Data and usage"), intro: msg("How long conversations are kept, how many tokens each widget may use a day, and the weekly digest.") },
  { id: "erase", group: "organization", title: msg("Erase a visitor's data"), intro: msg("For a request to erase someone's personal data: everything kept about one visitor goes, after you confirm.") },
  { id: "look", group: "organization", title: msg("Console look"), intro: msg("Your organization's name, logo and color. Everyone who signs in sees them.") },
  { id: "keys", group: "organization", title: msg("API keys"), intro: msg("Keys for programs and AI tools that use this console's API.") },
  { id: "sign-in", group: "installation", title: msg("Theme and sign-in page"), intro: msg("The look of both consoles and of the sign-in page, for every organization on this server.") },
  { id: "vendor", group: "installation", title: msg("Vendor details"), intro: msg("Who supplies and runs this installation, for privacy and tender documents. One set for the whole server.") },
];

const GROUPS: readonly Group[] = ["organization", "installation"];
const GROUP_TITLES: Record<Group, string> = { organization: msg("Your organization"), installation: msg("This installation") };

export function SettingsPage() {
  const { t } = useI18n();
  const key = useQueryKey();
  const { state } = useSession();
  const owner = state.status === "signed-in" && state.me.role === "owner";
  const settings = useQuery({ queryKey: key("settings"), queryFn: ({ signal }) => api<TenantSettings>("/v1/admin/settings", { signal }) });
  const vendor = useQuery({ queryKey: key("settings", "vendor"), queryFn: ({ signal }) => api<VendorSettingsView>("/v1/admin/settings/vendor", { signal }) });
  const theme = useQuery({ queryKey: key("settings", "console-theme"), queryFn: ({ signal }) => api<ConsoleThemeView>("/v1/admin/settings/console-theme", { signal }) });
  const page = useQuery({ queryKey: key("settings", "sign-in-page"), queryFn: ({ signal }) => api<SignInPageView>("/v1/admin/settings/sign-in-page", { signal }) });
  const keys = useQuery({ queryKey: key("keys"), queryFn: ({ signal }) => api<ApiKey[]>("/v1/admin/keys", { signal }) });
  const offered = CATEGORIES;

  // The category shown: the one in the address, else the first.
  const hash = useRouterState({ select: (s) => s.location.hash });
  const navigate = useNavigate();
  const current = offered.find((c) => c.id === hash)?.id ?? offered[0]!.id;
  const choose = (id: string) =>
    void navigate({ to: "/$pageId", params: { pageId: "settings" }, search: (prev: Record<string, unknown>) => prev, hash: id, replace: true, resetScroll: false, hashScrollIntoView: false });
  // A category is drawn once it has been shown, and kept: what was typed in it stays while another is shown.
  const [visited, setVisited] = React.useState<ReadonlySet<string>>(() => new Set([current]));
  React.useEffect(() => setVisited((v) => (v.has(current) ? v : new Set([...v, current]))), [current]);

  const [dirty, setDirty] = React.useState<Readonly<Record<string, boolean>>>({});
  const marks = React.useMemo(() => Object.fromEntries(CATEGORIES.map((c) => [c.id, (d: boolean) => setDirty((all) => (all[c.id] === d ? all : { ...all, [c.id]: d }))])), []);
  const guard = useUnsavedGuard(Object.values(dirty).some(Boolean));

  const content = (id: string): React.ReactNode => {
    switch (id) {
      case "data":
        return settings.data ? <DataUsage settings={settings.data} owner={owner} queryKey={key("settings")} onDirty={marks.data!} /> : null;
      case "erase":
        return <EraseData />;
      case "look":
        return settings.data ? <ConsoleLook settings={settings.data} page={page.data?.page} queryKey={key("settings")} onDirty={marks.look!} /> : null;
      case "keys":
        return keys.data ? <ApiKeys keys={keys.data} queryKey={key("keys")} /> : null;
      case "sign-in":
        return theme.data && page.data ? (
          <ThemeSignIn theme={theme.data} page={page.data} themeKey={key("settings", "console-theme")} pageKey={key("settings", "sign-in-page")} onDirty={marks["sign-in"]!} />
        ) : null;
      case "vendor":
        return vendor.data ? <Vendor view={vendor.data} queryKey={key("settings", "vendor")} onDirty={marks.vendor!} /> : null;
    }
    return null;
  };
  const queries = { data: [settings], look: [settings, page], keys: [keys], "sign-in": [theme, page], vendor: [vendor] } as Record<string, (typeof settings | typeof page)[] | undefined>;
  const notSaved = t("Not saved");

  return (
    <>
      <PageHeading title={t("Settings")} description={t("Your organization's settings, and those of this whole installation.")} />
      <div className="grid items-start gap-6 md:grid-cols-[--spacing(52)_minmax(0,1fr)] md:gap-8 lg:grid-cols-[--spacing(60)_minmax(0,1fr)]">
        {/* Phones: the categories as one choice, so the settings start at the top of the screen. */}
        <div className="md:hidden">
          <label htmlFor="settings-category" className="mb-1.5 block text-sm font-medium">
            {t("Category")}
          </label>
          <NativeSelect id="settings-category" className="w-full" value={current} onChange={(e) => choose(e.target.value)}>
            {GROUPS.map((g) => (
              <optgroup key={g} label={t(GROUP_TITLES[g])}>
                {offered
                  .filter((c) => c.group === g)
                  .map((c) => (
                    <NativeSelectOption key={c.id} value={c.id}>
                      {dirty[c.id] ? `${t(c.title)} · ${notSaved}` : t(c.title)}
                    </NativeSelectOption>
                  ))}
              </optgroup>
            ))}
          </NativeSelect>
        </div>
        {/* Wider screens: the categories as a list of links beside the settings, as mature settings pages do. */}
        <nav aria-label={t("Settings categories")} className="hidden flex-col gap-4 md:sticky md:top-4 md:flex">
          {GROUPS.map((g) => (
            <div key={g} role="group" aria-labelledby={`settings-group-${g}`} className="flex flex-col gap-0.5">
              <p id={`settings-group-${g}`} className="px-3 pb-1 text-2xs font-semibold tracking-label text-muted-foreground uppercase">
                {t(GROUP_TITLES[g])}
              </p>
              {offered
                .filter((c) => c.group === g)
                .map((c) => (
                  <a
                    key={c.id}
                    href={`#${c.id}`}
                    aria-current={c.id === current ? "true" : undefined}
                    onClick={(e) => {
                      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      choose(c.id);
                    }}
                    className="flex min-h-9 items-center justify-between gap-2 rounded-lg border-s-2 border-transparent px-3 py-1.5 text-start text-sm font-medium text-foreground outline-none hover:bg-accent focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50 aria-[current=true]:border-primary aria-[current=true]:bg-card aria-[current=true]:font-semibold aria-[current=true]:text-primary pointer-coarse:min-h-(--target-touch)"
                  >
                    <span>{t(c.title)}</span>
                    {dirty[c.id] ? (
                      <>
                        <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-attention" />
                        <span className="sr-only">, {notSaved}</span>
                      </>
                    ) : null}
                  </a>
                ))}
            </div>
          ))}
        </nav>
        <div className="min-w-0">
          {offered.map((c) => {
            const shown = c.id === current;
            const waiting = queries[c.id] ?? [];
            const failed = waiting.find((q) => q.isError);
            return (
              <section key={c.id} hidden={!shown} aria-labelledby={`settings-${c.id}-title`} className="flex flex-col gap-6" data-category={c.id}>
                <header className="flex flex-col gap-1">
                  <h2 id={`settings-${c.id}-title`} className="font-heading text-lg font-semibold text-heading">
                    {t(c.title)}
                  </h2>
                  <p className="max-w-prose text-sm text-muted-foreground">
                    {t(c.intro)}
                    {c.group === "installation" ? ` ${t("Changes apply to every organization on this server.")}` : null}
                  </p>
                </header>
                {failed ? (
                  <LoadError title={t("The settings could not be loaded")} error={failed.error} retry={() => waiting.forEach((q) => q.isError && void q.refetch())} />
                ) : waiting.some((q) => q.isPending) ? (
                  <div className="flex flex-col gap-3" role="status" aria-label={t("Loading")}>
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-40 w-full" />
                  </div>
                ) : visited.has(c.id) ? (
                  content(c.id)
                ) : null}
              </section>
            );
          })}
        </div>
      </div>
      {guard.prompt}
    </>
  );
}
