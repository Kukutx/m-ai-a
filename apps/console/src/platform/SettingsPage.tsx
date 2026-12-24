/**
 * Provider settings: who supplies and hosts the service, shown to every customer and in the documents a data-protection
 * officer or a tender asks for (GET and PATCH /v1/platform/vendor); the sign-in floor under every customer; the
 * platform keys scripts use. Changing the vendor details needs `platform:vendor.write`; the server records each change
 * in every customer's audit log.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PlatformApiKey, PlatformApiKeyList, VendorSettingsPatch, VendorSettingsView } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { Pencil } from "lucide-react";
import { SelectField, TextField, focusRefused, labelsIn, refusedOf } from "../pages/knowledge/fields";
import { ApiError, api } from "../session/api";
import { useQueryKey } from "../session/session";
import { DataTable, type Column } from "../shell/DataTable";
import { ErrorNotice, LoadError, errorWords } from "../shell/ErrorNotice";
import { FactList, FactListLoading } from "../shell/FactList";
import { Section } from "../shell/Section";
import { useUnsavedGuard } from "../shell/unsaved";
import { Half, Halves } from "./Halves";
import { PlatformHeading } from "./PlatformHeading";
import { usePlatformCan } from "./platformSession";
import { SignInFloorFacts } from "./SignInPolicy";
import { PLATFORM_ROLE, ago, counted, day, fullTime } from "./words";

export function PlatformSettingsPage() {
  const { t } = useI18n();
  const can = usePlatformCan();
  return (
    <>
      <PlatformHeading title={t("Provider settings")} description={t("Who supplies and hosts the service, the sign-in floor under every customer, and the keys scripts use.")} />
      <Halves>
        <Half>
          <VendorSection editable={can("platform:vendor.write")} />
        </Half>
        <Half>
          <Section title={t("Console sign-in: the floor")} description={t("No customer's rule can be weaker than this. Each customer's own rule is on its page, Settings.")}>
            <SignInFloorFacts />
          </Section>
          {can("platform:keys.manage") ? <KeysSection /> : null}
        </Half>
      </Halves>
    </>
  );
}

type VendorForm = Record<"legalName" | "address" | "privacyContact" | "securityContact" | "supportPeriodMonths" | "hostingProvider" | "hostingCountry", string>;

const formOf = (v: VendorSettingsView["vendor"]): VendorForm => ({
  legalName: v.legalName ?? "",
  address: v.address ?? "",
  privacyContact: v.privacyContact ?? "",
  securityContact: v.securityContact ?? "",
  supportPeriodMonths: v.supportPeriodMonths === null ? "" : String(v.supportPeriodMonths),
  hostingProvider: v.hostingProvider ?? "",
  hostingCountry: v.hostingCountry ?? "",
});

/** Only what changed; an emptied field is cleared (null). */
export function vendorPatch(before: VendorForm, after: VendorForm): VendorSettingsPatch {
  const patch: Record<string, unknown> = {};
  for (const k of Object.keys(after) as (keyof VendorForm)[]) {
    if (after[k].trim() === before[k].trim()) continue;
    const v = after[k].trim();
    patch[k] = v === "" ? null : k === "supportPeriodMonths" ? Number(v) : v;
  }
  return patch as VendorSettingsPatch;
}

function useCountryName(): (code: string) => string {
  const { lang } = useI18n();
  return React.useCallback(
    (code: string) => {
      try {
        return new Intl.DisplayNames([lang], { type: "region" }).of(code) ?? code;
      } catch {
        return code;
      }
    },
    [lang],
  );
}

/** The names of the vendor's facts, in their order. */
const VENDOR_FACTS = [
  msg("Legal name"),
  msg("Registered address"),
  msg("Data protection officer or privacy contact"),
  msg("Security contact"),
  msg("Support period"),
  msg("Hosting provider"),
  msg("Hosting country"),
] as const;

function VendorSection({ editable }: { editable: boolean }) {
  const i18n = useI18n();
  const { t, lang } = i18n;
  const key = useQueryKey();
  const country = useCountryName();
  const [editing, setEditing] = React.useState(false);
  const q = useQuery({ queryKey: key("platform", "vendor"), queryFn: ({ signal }) => api<VendorSettingsView>("/v1/platform/vendor", { signal }) });
  const unset = t("Not set");
  return (
    <Section title={t("Vendor details")} description={t("Who supplies and runs this installation. Every customer sees them, and the documents for a data-protection officer or a tender quote them.")}>
      {q.isPending ? (
        <>
          <FactListLoading label={t("Vendor details")} names={VENDOR_FACTS.map((x) => t(x))} />
          {editable ? <Skeleton className="h-8.5 w-28 self-end pointer-coarse:h-(--target-touch)" /> : null}
        </>
      ) : q.isError && !q.data ? (
        <LoadError title={t("The vendor details could not be loaded")} error={q.error} retry={() => void q.refetch()} />
      ) : (
        <>
          <FactList
            label={t("Vendor details")}
            facts={[
              { name: t(VENDOR_FACTS[0]), value: q.data.vendor.legalName ?? unset },
              { name: t(VENDOR_FACTS[1]), value: q.data.vendor.address ?? unset },
              { name: t(VENDOR_FACTS[2]), value: q.data.vendor.privacyContact ?? unset },
              { name: t(VENDOR_FACTS[3]), value: q.data.vendor.securityContact ?? unset },
              {
                name: t(VENDOR_FACTS[4]),
                value: q.data.vendor.supportPeriodMonths !== null ? counted(i18n, q.data.vendor.supportPeriodMonths, msg("{0} month"), msg("{0} months")) : unset,
              },
              { name: t(VENDOR_FACTS[5]), value: q.data.vendor.hostingProvider ?? unset },
              {
                name: t(VENDOR_FACTS[6]),
                value: q.data.vendor.hostingCountry ? (
                  <span className="flex flex-wrap items-center gap-2">
                    {country(q.data.vendor.hostingCountry)}
                    {q.data.hostingInEu ? <Badge variant="neutral">{t("EU")}</Badge> : null}
                  </span>
                ) : (
                  unset
                ),
              },
            ]}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {q.data.updatedAt ? (q.data.updatedBy ? t("Last saved by {0} on {1}.", q.data.updatedBy, fullTime(lang, q.data.updatedAt)) : t("Last saved on {0}.", fullTime(lang, q.data.updatedAt))) : null}
            </p>
            {editable ? (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil aria-hidden="true" />
                {t("Edit")}
              </Button>
            ) : null}
          </div>
          {editing ? <VendorDialog view={q.data} onClose={() => setEditing(false)} /> : null}
        </>
      )}
    </Section>
  );
}

const FORM = "vendor";

function VendorDialog({ view, onClose }: { view: VendorSettingsView; onClose: () => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const country = useCountryName();
  const opened = React.useMemo(() => formOf(view.vendor), [view]);
  const [form, setForm] = React.useState<VendorForm>(opened);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const content = React.useRef<HTMLDivElement>(null);
  const patch = vendorPatch(opened, form);
  const dirty = Object.keys(patch).length > 0;
  const guard = useUnsavedGuard(dirty);
  const save = useMutation({
    mutationFn: () => api<VendorSettingsView>("/v1/platform/vendor", { method: "PATCH", body: patch }),
    onSuccess: (saved) => {
      queryClient.setQueryData(key("platform", "vendor"), saved);
      guard.allowNextMove();
      onClose();
    },
    onError: () => setLabels(labelsIn(content.current)),
  });
  const words = save.error ? errorWords({ t, lang }, save.error, labels) : null;
  const refused = refusedOf(words);
  React.useEffect(() => {
    if (save.error) focusRefused(content.current, FORM, refused);
  }, [save.error]);
  const set = (k: keyof VendorForm) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const countries = [...view.countries].map((c) => [c.code, country(c.code)] as const).sort((a, b) => a[1].localeCompare(b[1], lang));
  return (
    <>
      <Dialog open onOpenChange={(o) => o || save.isPending || guard.leave(onClose)}>
        <DialogContent size="reader" className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("Edit the vendor details")}</DialogTitle>
            <DialogDescription>{t("Every customer sees the change, and it is written in each customer's audit log. An emptied field is cleared.")}</DialogDescription>
          </DialogHeader>
          <div ref={content}>
            <form
              id="vendor-form"
              className="flex flex-col gap-5"
              onSubmit={(e) => {
                e.preventDefault();
                if (dirty && !save.isPending) save.mutate();
              }}
            >
              <TextField form={FORM} path="legalName" label={t("Legal name")} maxLength={200} value={form.legalName} onChange={set("legalName")} refused={refused} autoFocus />
              <TextField form={FORM} path="address" label={t("Registered address")} maxLength={500} value={form.address} onChange={set("address")} refused={refused} />
              <TextField
                form={FORM}
                path="privacyContact"
                label={t("Data protection officer or privacy contact")}
                hint={t("A name, an e-mail address or an https:// page.")}
                maxLength={300}
                value={form.privacyContact}
                onChange={set("privacyContact")}
                refused={refused}
              />
              <TextField
                form={FORM}
                path="securityContact"
                label={t("Security contact")}
                hint={t("Where to report a vulnerability: an e-mail address or an https:// page.")}
                maxLength={300}
                value={form.securityContact}
                onChange={set("securityContact")}
                refused={refused}
              />
              <TextField
                form={FORM}
                path="supportPeriodMonths"
                label={t("Support period, in months")}
                hint={t("How long each version receives security updates after its release.")}
                type="number"
                inputMode="numeric"
                min={1}
                max={600}
                value={form.supportPeriodMonths}
                onChange={set("supportPeriodMonths")}
                refused={refused}
              />
              <TextField form={FORM} path="hostingProvider" label={t("Hosting provider")} maxLength={200} value={form.hostingProvider} onChange={set("hostingProvider")} refused={refused} />
              <SelectField
                form={FORM}
                path="hostingCountry"
                label={t("Hosting country")}
                value={form.hostingCountry}
                onChange={set("hostingCountry")}
                options={[["", t("Not set")], ...countries]}
                refused={refused}
              />
            </form>
            {save.error ? (
              <div className="mt-5">
                <ErrorNotice error={save.error} labels={labels} />
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={save.isPending} onClick={() => guard.leave(onClose)}>
              {t("Cancel")}
            </Button>
            <Button type="submit" form="vendor-form" disabled={!dirty || save.isPending}>
              {save.isPending ? <Spinner aria-hidden="true" /> : null}
              {t("Save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}

/** Platform keys, read only: name, role, when it ends, when last used. */
function KeysSection() {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const q = useQuery({ queryKey: key("platform", "keys"), queryFn: ({ signal }) => api<PlatformApiKeyList>("/v1/platform/keys", { signal }), retry: false });
  const columns: Column<PlatformApiKey>[] = [
    {
      head: t("Name"),
      cell: (k) => (
        <div className="flex min-w-0 flex-col">
          <span className="font-medium break-words">{k.name}</span>
          <span className="font-mono text-xs text-muted-foreground">{k.prefix}…</span>
        </div>
      ),
    },
    { head: t("Role"), cell: (k) => t(PLATFORM_ROLE[k.role]) },
    {
      head: t("Ends"),
      glance: "label",
      cell: (k) =>
        k.revokedAt ? <Badge variant="neutral">{t("Revoked")}</Badge> : Date.parse(k.expiresAt) < Date.now() ? <Badge variant="neutral">{t("Expired")}</Badge> : day(lang, k.expiresAt),
    },
    { head: t("Last used"), cell: (k) => (k.lastUsedAt ? <span title={fullTime(lang, k.lastUsedAt)}>{ago(lang, k.lastUsedAt)}</span> : t("never")) },
  ];
  return (
    <Section title={t("Platform keys")} description={t("For scripts that call the platform API: each has one role and an end date, and never manages operators or keys.")}>
      {q.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : q.isError && !q.data ? (
        q.error instanceof ApiError && q.error.status === 404 ? (
          <p className="text-sm text-muted-foreground">{t("This server has no platform keys yet.")}</p>
        ) : (
          <LoadError title={t("The platform keys could not be loaded")} error={q.error} retry={() => void q.refetch()} />
        )
      ) : q.data.items.length ? (
        <DataTable label={t("Platform keys")} rows={q.data.items} rowKey={(k) => k.id} columns={columns} titles />
      ) : (
        <p className="text-sm text-muted-foreground">{t("No platform keys yet.")}</p>
      )}
    </Section>
  );
}
