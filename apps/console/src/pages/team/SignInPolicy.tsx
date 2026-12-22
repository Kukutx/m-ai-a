/**
 * The organization's sign-in policy (1.0.54), on the Team page under Passwords: Standard, Strict or the Owner's own
 * rules, never looser than the server's (GET and PUT /v1/admin/settings/sign-in-policy). Everyone who sees the page
 * reads the rules; Owners change them. People without two-step verification set it up at their next sign-in, so nobody
 * is locked out.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Me, SignInPolicyInput, SignInPolicyView, SignInRules } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { FieldDescription, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Label } from "@m-ai-a/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle } from "lucide-react";
import { api, ApiError } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { FactList } from "../../shell/FactList";
import { Section } from "../../shell/Section";
import { SelectField, TextField } from "../knowledge/fields";

type Choice = "standard" | "strict" | "custom";
const FORM = "sign-in-policy";
const IDLE_MIN = 10;

/** The rules in words, as the Settings page lists them. */
function useRulesText() {
  const { t, plural } = useI18n();
  const days = (n: number) => (n === 0 ? t("at once") : plural(n, "{0} day", "{0} days"));
  return {
    who: (r: SignInRules) => (r.secondFactor === "everyone" ? t("Everyone") : t("Owners and Admins")),
    days,
    session: (r: SignInRules) => plural(r.sessionHours, "up to {0} hour", "up to {0} hours"),
    idle: (r: SignInRules) => (r.idleMinutes > 0 ? plural(r.idleMinutes, "after {0} minute", "after {0} minutes") : t("No limit")),
    line: (r: SignInRules) =>
      r.secondFactor === "everyone"
        ? t("Two-step verification for everyone ({0} to set it up, Owners and Admins {1}); sessions of up to {2} hours; signed out after {3} minutes with no console open.", days(r.graceDays), days(r.adminGraceDays), r.sessionHours, r.idleMinutes)
        : t("Two-step verification for Owners and Admins ({0} to set it up); sessions of up to {1} hours; signed out after {2} minutes with no console open.", days(r.adminGraceDays), r.sessionHours, r.idleMinutes),
  };
}

/** Why the server refused a change, in words; null: the console's usual words. */
function useRefusal() {
  const { t } = useI18n();
  return (error: unknown): string | null => {
    if (!(error instanceof ApiError)) return null;
    const d = error.details ?? {};
    switch (error.reason ?? d.reason) {
      case "second_factor_first":
        return t("Set up your own two-step verification first (My account): the policy applies to you too.");
      case "platform_policy":
        return t("This is the provider's own organization: its sign-in rules are fixed.");
      case "below_floor":
        return t("This server allows at most {0} for this rule.", String(d.floor));
      case "idle_too_short":
        return t("With no console open: at least {0} minutes, or the console signs people out while they work.", String(d.minimum));
      default:
        return null;
    }
  };
}

export function SignInPolicyCard({ me }: { me: Pick<Me, "role"> }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const view = useQuery({
    queryKey: key("settings", "sign-in-policy"),
    queryFn: ({ signal }) => api<SignInPolicyView>("/v1/admin/settings/sign-in-policy", { signal }),
    // A server before 1.0.54 has none: the section is left out.
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
  });
  if (view.isPending) return null;
  if (view.isError) return view.error instanceof ApiError && view.error.status === 404 ? null : <ErrorNotice error={view.error} retry={() => void view.refetch()} />;
  return (
    <Section title={t("Sign-in policy")} description={t("How people sign in to this organization's console. The rules never go below what this server requires.")}>
      <Policy view={view.data} owner={me.role === "owner"} />
    </Section>
  );
}

function Policy({ view, owner }: { view: SignInPolicyView; owner: boolean }) {
  const { t, plural } = useI18n();
  const text = useRulesText();
  const p = view.policy;
  const names: Record<string, string> = { standard: t("Standard"), strict: t("Strict"), custom: t("Custom"), platform: t("Fixed by the provider") };
  const [editing, setEditing] = React.useState(false);
  return (
    <>
      {p.preset === "platform" ? (
        <Alert>
          <AlertCircle />
          <AlertDescription>{t("This is the provider's own organization: its sign-in rules are fixed.")}</AlertDescription>
        </Alert>
      ) : null}
      <FactList
        label={t("Sign-in policy")}
        facts={[
          { name: t("Policy"), value: view.chosen ? names[p.preset] : t("{0} (the server's rules: no policy chosen yet)", names[p.preset]!) },
          { name: t("Two-step verification for"), value: text.who(p) },
          ...(p.secondFactor === "everyone" ? [{ name: t("Days for everyone else to set it up"), value: text.days(p.graceDays) }] : []),
          { name: t("Days for Owners and Admins to set it up"), value: text.days(p.adminGraceDays) },
          { name: t("Longest session"), value: text.session(p) },
          { name: t("Signed out with no console open"), value: text.idle(p) },
          {
            name: t("Without two-step verification yet"),
            value: view.withoutSecondFactor
              ? plural(view.withoutSecondFactor, "{0} person: they set it up at their next sign-in", "{0} people: they set it up at their next sign-in")
              : t("Nobody"),
          },
        ]}
      />
      {owner && p.preset !== "platform" ? (
        editing ? (
          <PolicyForm view={view} done={() => setEditing(false)} />
        ) : (
          <div>
            <Button variant="outline" onClick={() => setEditing(true)}>
              {t("Change the sign-in policy")}
            </Button>
          </div>
        )
      ) : p.preset !== "platform" ? (
        <p className="text-sm text-muted-foreground">{t("Only an Owner can change the sign-in policy.")}</p>
      ) : null}
    </>
  );
}

function PolicyForm({ view, done }: { view: SignInPolicyView; done: () => void }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const text = useRulesText();
  const refusal = useRefusal();
  const { floor, presets } = view;
  const current = view.policy;
  const [choice, setChoice] = React.useState<Choice>(current.preset === "platform" ? "standard" : current.preset);
  const start = current.preset === "custom" ? current : presets.strict;
  const [rules, setRules] = React.useState({
    secondFactor: start.secondFactor,
    graceDays: String(start.graceDays),
    adminGraceDays: String(start.adminGraceDays),
    sessionHours: String(Math.min(start.sessionHours, floor.sessionHours)),
    idleMinutes: String(start.idleMinutes > 0 ? start.idleMinutes : floor.idleMinutes || 60),
  });
  const set = (k: keyof typeof rules) => (v: string) => setRules((r) => ({ ...r, [k]: v }));
  const custom = (): SignInRules => ({
    secondFactor: rules.secondFactor,
    graceDays: Number(rules.graceDays),
    adminGraceDays: Number(rules.adminGraceDays),
    sessionHours: Number(rules.sessionHours),
    idleMinutes: Number(rules.idleMinutes),
  });
  const next = choice === "custom" ? custom() : presets[choice];
  const save = useMutation({
    mutationFn: () => {
      const body: SignInPolicyInput = choice === "custom" ? { preset: "custom", ...custom() } : { preset: choice };
      return api<SignInPolicyView>("/v1/admin/settings/sign-in-policy", { method: "PUT", body });
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(key("settings", "sign-in-policy"), saved);
      done();
    },
  });
  const why = save.isError ? refusal(save.error) : null;
  const shorter = next.sessionHours < current.sessionHours;
  return (
    <form
      className="flex flex-col gap-4 rounded-lg border bg-card p-4 text-card-foreground"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <FieldSet>
        <FieldLegend>{t("Sign-in policy")}</FieldLegend>
        <RadioGroup value={choice} onValueChange={(v) => setChoice(v as Choice)} aria-label={t("Sign-in policy")}>
          {(["standard", "strict", "custom"] as const).map((c) => (
            <div key={c} className="flex items-start gap-2">
              <RadioGroupItem id={`${FORM}-${c}`} value={c} aria-describedby={`${FORM}-${c}-hint`} className="mt-0.5" />
              <div className="flex flex-col gap-0.5">
                <Label htmlFor={`${FORM}-${c}`} variant="option">
                  {c === "standard" ? t("Standard") : c === "strict" ? t("Strict") : t("Custom")}
                </Label>
                <FieldDescription id={`${FORM}-${c}-hint`}>{c === "custom" ? t("Choose each rule, within what this server allows.") : text.line(presets[c])}</FieldDescription>
              </div>
            </div>
          ))}
        </RadioGroup>
      </FieldSet>
      {choice === "custom" ? (
        <FieldSet>
          <FieldLegend>{t("Custom rules")}</FieldLegend>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              form={FORM}
              path="secondFactor"
              label={t("Two-step verification for")}
              value={rules.secondFactor}
              onChange={(v) => setRules((r) => ({ ...r, secondFactor: v }))}
              options={[
                ["admins", t("Owners and Admins")],
                ["everyone", t("Everyone")],
              ] as const}
            />
            {rules.secondFactor === "everyone" ? (
              <TextField form={FORM} path="graceDays" label={t("Days for everyone else to set it up")} type="number" inputMode="numeric" min={0} max={floor.graceDays} required value={rules.graceDays} onChange={set("graceDays")} hint={t("0: at their next sign-in. At most {0}.", String(floor.graceDays))} />
            ) : null}
            <TextField form={FORM} path="adminGraceDays" label={t("Days for Owners and Admins to set it up")} type="number" inputMode="numeric" min={0} max={floor.adminGraceDays} required value={rules.adminGraceDays} onChange={set("adminGraceDays")} hint={t("0: at their next sign-in. At most {0}.", String(floor.adminGraceDays))} />
            <TextField form={FORM} path="sessionHours" label={t("Longest session (hours)")} type="number" inputMode="numeric" min={1} max={floor.sessionHours} required value={rules.sessionHours} onChange={set("sessionHours")} hint={t("At most {0}.", String(floor.sessionHours))} />
            <TextField
              form={FORM}
              path="idleMinutes"
              label={t("Signed out after (minutes with no console open)")}
              type="number"
              inputMode="numeric"
              min={IDLE_MIN}
              max={floor.idleMinutes > 0 ? floor.idleMinutes : 1440}
              required
              value={rules.idleMinutes}
              onChange={set("idleMinutes")}
              hint={floor.idleMinutes > 0 ? t("From {0} to {1}.", String(IDLE_MIN), String(floor.idleMinutes)) : t("At least {0}.", String(IDLE_MIN))}
            />
          </div>
        </FieldSet>
      ) : null}
      {shorter ? <p className="text-sm">{t("Sessions started more than {0} hours ago end when you save.", String(next.sessionHours))}</p> : null}
      {next.secondFactor === "everyone" && current.secondFactor !== "everyone" ? (
        <p className="text-sm">{t("People without two-step verification set it up at their next sign-in.")}</p>
      ) : null}
      {why ? (
        <Alert variant="destructive" role="alert">
          <AlertCircle />
          <AlertDescription>{why}</AlertDescription>
        </Alert>
      ) : save.isError ? (
        <ErrorNotice error={save.error} />
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? <Spinner /> : null}
          {t("Save")}
        </Button>
        <Button type="button" variant="outline" onClick={done} disabled={save.isPending}>
          {t("Cancel")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("Every Owner gets an e-mail when the policy changes.")}</p>
    </form>
  );
}
