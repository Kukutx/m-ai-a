/**
 * Settings, read-only: how long conversations are kept and the daily budget, the console's look, the vendor's
 * details and the API keys, as the classic console's Settings shows them (GET /settings, /settings/vendor, /keys).
 * Changing them, and erasing a visitor's data, stay in the classic console until the forms move. The installation's
 * examples are deleted here too: this is their lasting place, once the Overview offers them no more.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { ApiKey, SetupExamples, TenantSettings, VendorSettingsView } from "@m-ai-a/protocol";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { dateWithTime } from "@m-ai-a/ui/lib/moment";
import { AlertCircle, TriangleAlert } from "lucide-react";
import { formats } from "../../format";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { brandName } from "../../brand";
import { DataTable, type Column } from "../../shell/DataTable";
import { FactList } from "../../shell/FactList";
import { PageHeading } from "../../shell/PageHeading";
import { Section } from "../../shell/Section";
import { ClassicConsoleLink } from "../ClassicPage";
import { Examples, Said, useSetup } from "../overview/SetupCard";

const SCOPES: Record<string, string> = { mcp: msg("Knowledge for AI tools (MCP)"), admin: msg("Full admin access") };
const ACCESS: Record<string, string> = { public: msg("Everyone"), users: msg("Anyone signed in") };

export function SettingsPage() {
  const { t } = useI18n();
  const key = useQueryKey();
  const settings = useQuery({ queryKey: key("settings"), queryFn: ({ signal }) => api<TenantSettings>("/v1/admin/settings", { signal }) });
  const vendor = useQuery({ queryKey: key("settings", "vendor"), queryFn: ({ signal }) => api<VendorSettingsView>("/v1/admin/settings/vendor", { signal }) });
  const keys = useQuery({ queryKey: key("keys"), queryFn: ({ signal }) => api<ApiKey[]>("/v1/admin/keys", { signal }) });
  const queries = [settings, vendor, keys];
  const setup = useSetup();

  return (
    <>
      <PageHeading
        title={t("Settings")}
        description={t("What is set for your organization. To change it, or to erase a visitor's data, use the classic console for now.")}
        actions={<ClassicConsoleLink pageId="settings" />}
      />
      {queries.some((q) => q.isPending) || (setup.isLoading && setup.failureCount === 0) ? (
        <div className="flex flex-col gap-3" role="status" aria-label={t("Loading")}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-40 w-full" />
          ))}
        </div>
      ) : settings.isError || vendor.isError || keys.isError ? (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>{t("The settings could not be loaded")}</AlertTitle>
          <AlertDescription>
            <p>{t("Check the connection and try again.")}</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={() => queries.forEach((q) => q.isError && void q.refetch())}>
              {t("Try again")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <div className="flex flex-col gap-8">
          <DataAndUsage settings={settings.data!} />
          <ConsoleLook brand={settings.data!.brand} />
          <Vendor view={vendor.data!} />
          <Keys keys={keys.data!} />
          <ExamplesSection examples={setup.data?.examples ?? null} />
        </div>
      )}
    </>
  );
}

/** What the installation made to try the product, for who may delete it, while there is any. */
function ExamplesSection({ examples }: { examples: SetupExamples | null }) {
  const { t } = useI18n();
  const title = React.useRef<HTMLHeadingElement>(null);
  const [said, setSaid] = React.useState("");
  if (!examples && !said) return null;
  return (
    <Section title={t("Examples")} titleRef={title}>
      {examples ? <Examples examples={examples} title={title} onDone={setSaid} lasting /> : null}
      <Said text={examples ? "" : said} />
    </Section>
  );
}

function DataAndUsage({ settings: st }: { settings: TenantSettings }) {
  const { t, plural, lang } = useI18n();
  const { state } = useSession();
  const f = formats(lang);
  const defaults = st.serverDefaults;
  const days = (n: number) => plural(n, "{0} day", "{0} days");
  const owner = state.status === "signed-in" && state.me.role === "owner";
  const forever = st.retentionDays === null && !defaults?.retentionDays;
  return (
    <Section title={t("Data and usage")}>
      {forever ? (
        <Alert>
          <TriangleAlert />
          <AlertDescription>
            {owner
              ? t("Conversations are kept forever: set a retention period.")
              : t("Conversations are never deleted. Personal data should not be kept longer than needed (GDPR): ask an Owner to set a retention period.")}
          </AlertDescription>
        </Alert>
      ) : null}
      <FactList
        label={t("Data and usage")}
        facts={[
          {
            name: t("Conversations deleted after"),
            value: st.retentionDays !== null ? days(st.retentionDays) : defaults?.retentionDays ? t("Server default: {0}", days(defaults.retentionDays)) : t("Keep forever"),
          },
          {
            name: t("Daily token budget per widget"),
            value:
              st.dailyTokenBudget !== null ? f.num(st.dailyTokenBudget) : defaults?.dailyTokenBudget ? t("Server default: {0}", f.num(defaults.dailyTokenBudget)) : t("No daily limit."),
          },
          { name: t("Weekly insights digest"), value: st.weeklyDigest ? t("On") : t("Off") },
        ]}
      />
    </Section>
  );
}

function ConsoleLook({ brand }: { brand: TenantSettings["brand"] }) {
  const { t } = useI18n();
  const { state } = useSession();
  // Without its own name or logo, the console shows the installation's mark (its sign-in page's), else the product's.
  const page = state.status === "signed-in" ? state.me.brand.page : undefined;
  return (
    <Section title={t("Console look")}>
      <FactList
        label={t("Console look")}
        facts={[
          { name: t("Name"), value: brand.name ?? `${t("Default")} (${brandName({ page })})` },
          { name: t("Subtitle"), value: brand.subtitle ?? `${t("Default")} (${t("Admin console")})` },
          {
            name: t("Logo or icon"),
            value: brand.logo ? (
              <img src={brand.logo} alt={t("Current logo")} className="size-10 rounded-md border bg-background object-contain p-0.5" />
            ) : page?.logo ? (
              <span className="flex items-center gap-2">
                <img src={page.logo} alt={t("The sign-in page's logo")} className="size-10 rounded-md border bg-background object-contain p-0.5" />
                {t("Default")}
              </span>
            ) : (
              t("None: the name is shown alone")
            ),
          },
          {
            name: t("Accent color"),
            value: brand.accentColor ? (
              <span className="inline-flex items-center gap-2">
                <span aria-hidden="true" className="size-5 shrink-0 rounded-sm border bg-(--swatch)" style={{ "--swatch": brand.accentColor } as React.CSSProperties} />
                <code className="font-mono">{brand.accentColor}</code>
              </span>
            ) : (
              t("Default")
            ),
          },
          { name: t("Support contact"), value: brand.supportContact ?? t("No support contact.") },
        ]}
      />
    </Section>
  );
}

function Vendor({ view }: { view: VendorSettingsView }) {
  const { t, plural, lang } = useI18n();
  const v = view.vendor;
  const unset = t("Not set");
  const date = (iso: string) => dateWithTime(lang, iso);
  const country = (code: string) => {
    let name = code;
    try {
      name = new Intl.DisplayNames([lang], { type: "region" }).of(code) ?? code;
    } catch {}
    return view.hostingInEu ? `${name} · ${t("EU")}` : name;
  };
  return (
    <Section
      title={t("Vendor details")}
      description={
        <>
          <p>{t("Who supplies and runs this installation, for the documents a data-protection officer or a tender asks for. One set for the whole server.")}</p>
          {view.editable ? null : <p>{t("Set by the operator of this server.")}</p>}
        </>
      }
    >
      <FactList
        label={t("Vendor details")}
        facts={[
          { name: t("Legal name"), value: v.legalName ?? unset },
          { name: t("Registered address"), value: v.address ?? unset },
          { name: t("Data protection officer or privacy contact"), value: v.privacyContact ?? unset },
          { name: t("Security contact"), value: v.securityContact ?? unset },
          { name: t("Support period"), value: v.supportPeriodMonths !== null ? plural(v.supportPeriodMonths, "{0} month", "{0} months") : unset },
          { name: t("Hosting provider"), value: v.hostingProvider ?? unset },
          { name: t("Hosting country"), value: v.hostingCountry ? country(v.hostingCountry) : unset },
        ]}
      />
      {view.updatedAt ? (
        <p className="text-sm text-muted-foreground">{view.updatedBy ? t("Last saved by {0} on {1}.", view.updatedBy, date(view.updatedAt)) : t("Last saved on {0}.", date(view.updatedAt))}</p>
      ) : null}
    </Section>
  );
}

function Keys({ keys }: { keys: ApiKey[] }) {
  const { t, lang } = useI18n();
  const { state } = useSession();
  const me = state.status === "signed-in" ? state.me : null;
  const date = (iso: string) => dateWithTime(lang, iso);
  const columns: Column<ApiKey>[] = [
    {
      head: t("Name"),
      cell: (k) => (
        <>
          <span className="font-medium" dir="auto">
            {k.name}
          </span>
          <span className="block font-mono text-xs text-muted-foreground">{k.prefix}…</span>
          {me?.type === "api_key" && me.id === k.id ? <span className="block text-xs text-muted-foreground">{t("This is the key you are signed in with.")}</span> : null}
        </>
      ),
    },
    {
      head: t("Scope"),
      stack: true,
      cell: (k) => (
        <>
          <span className="inline-flex flex-wrap gap-1">
            {k.scopes.map((s) => (
              <Badge key={s} variant="outline">
                {SCOPES[s] ? t(SCOPES[s]) : s}
              </Badge>
            ))}
          </span>
          {k.scopes.includes("mcp") ? <span className="block text-xs text-muted-foreground">{t("access: {0}", k.access.map((a) => (ACCESS[a] ? t(ACCESS[a]) : a)).join(", "))}</span> : null}
        </>
      ),
    },
    { head: t("Last used"), glance: "label", cell: (k) => (k.lastUsedAt ? date(k.lastUsedAt) : t("never")) },
  ];
  return (
    <Section title={t("API keys")}>
      {keys.length ? <DataTable label={t("API keys")} rows={keys} rowKey={(k) => k.id} columns={columns} /> : <p className="text-sm text-muted-foreground">{t("No API keys yet.")}</p>}
    </Section>
  );
}
