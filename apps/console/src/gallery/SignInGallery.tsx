/**
 * Every sign-in step in each of its states, without signing out: /console/gallery/sign-in?screen=<state>. For owners
 * and admins, as the gallery. The installation's sign-in page can be tried from the address, nothing saved: name,
 * subtitle, accent (#rrggbb), theme, org (the organisation a set-password link names), and the page's
 * texts and images (title, text, logo, logoName, mascot, background, serviceText, serviceLogo, poweredByName,
 * poweredByLogo; images only as addresses on this server).
 */
import { useRouterState } from "@tanstack/react-router";
import type { AuthMethods, ConsoleBrand, SignInPage } from "@m-ai-a/protocol";
import { useI18n } from "@m-ai-a/ui/i18n";
import { currentThemeName, setThemeName } from "@m-ai-a/ui/lib/theme";
import * as React from "react";
import { NotFoundPage } from "../pages/ClassicPage";
import { AppShell } from "../shell/AppShell";
import { useSession } from "../session/session";
import { SignInPreview, type SignInLook } from "../signin/AuthLayout";
import { RecoveryCodesView } from "../signin/RecoveryCodes";
import { TotpEnrolmentView } from "../signin/TotpEnrolment";
import { CodesLeftStep, ForgotSentStep, ForgotStep, LinkInvalidStep, SecondFactorStep, SetPasswordStep, SetupStep, SignInStep } from "../signin/screens";

export const SCREENS = [
  "signin",
  "other",
  "error",
  "ended",
  "sso",
  "keyfirst",
  "code",
  "codewrong",
  "codeended",
  "recovery",
  "setup2fa",
  "totp",
  "codes",
  "codesleft",
  "forgot",
  "sent",
  "reset",
  "typed",
  "invite",
  "expired",
] as const;
type Screen = (typeof SCREENS)[number];

const PAGE_FIELDS = ["title", "text", "logo", "logoName", "mascot", "background", "serviceText", "serviceLogo", "poweredByName", "poweredByLogo"] as const;
const IMAGES = new Set(["logo", "mascot", "background", "serviceLogo", "poweredByLogo"]);
/**
 * An image only from this server: a path with no spaces or control characters (the URL parser drops tabs and line
 * breaks, so "/\t/host" would reach another site), which resolves to this origin.
 */
export const localPath = (v: string, origin = location.origin) => {
  if (!v.startsWith("/") || /[\u0000-\u0020\u007f\\]/.test(v)) return false;
  try {
    return new URL(v, origin).origin === origin;
  } catch {
    return false;
  }
};

const EMAIL = "sara@example.com";
const METHODS: AuthMethods = { password: { enabled: true, forgotPassword: true }, sso: { enabled: false, tenantRequired: false }, keyFirst: false };
/** Ten codes in the server's shape (Crockford base32, three groups of four). */
const CODES = ["7KQ4-M2XD-9PRT", "3WCH-H6NB-Z8FJ", "D3VS-Q5MY-X2GM", "K7TP-R8CW-N4HE", "B5JM-T9QA-F4YW", "W6RD-M7EZ-C3KS", "S9HP-V2NB-G8XQ", "P4TZ-J6KM-A3VR", "E8YN-Q2WD-H5CB", "Z7GF-X3RT-M9KP"];

/** A stand-in for the server's QR code (not a working code): dark squares on white, as the real one. */
const sampleQr = (() => {
  const n = 25;
  let seed = 7;
  const cells: string[] = [];
  const finder = (x: number, y: number) => {
    for (const [cx, cy] of [
      [0, 0],
      [n - 7, 0],
      [0, n - 7],
    ] as const) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx >= 0 && dx < 7 && dy >= 0 && dy < 7) return dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4) ? 1 : 0;
      if (dx >= -1 && dx <= 7 && dy >= -1 && dy <= 7) return 0;
    }
    return -1;
  };
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      const f = finder(x, y);
      if (f === 1 || (f === -1 && seed % 7 < 3)) cells.push(`M${x + 2} ${y + 2}h1v1h-1z`);
    }
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 4} ${n + 4}" shape-rendering="crispEdges"><path d="${cells.join("")}"/></svg>`)}`;
})();

export function SignInGallery() {
  const { state } = useSession();
  const role = state.status === "signed-in" ? state.me.role : null;
  if (role !== "owner" && role !== "admin")
    return (
      <AppShell>
        <NotFoundPage />
      </AppShell>
    );
  return <Preview brand={state.status === "signed-in" ? state.me.brand : null} />;
}

function Preview({ brand }: { brand: ConsoleBrand | null }) {
  const { t, lang } = useI18n();
  // The installation's theme, given back when the gallery closes (the steps set the one tried).
  const [served] = React.useState(currentThemeName);
  React.useEffect(() => () => setThemeName(served), [served]);
  const q = new URLSearchParams(useRouterState({ select: (s) => s.location.searchStr }));
  const asked = q.get("screen") ?? "signin";
  const screen: Screen = (SCREENS as readonly string[]).includes(asked) ? (asked as Screen) : "signin";
  const page: Partial<SignInPage> = {};
  for (const k of PAGE_FIELDS) {
    const v = q.get(k);
    if (v && (!IMAGES.has(k) || localPath(v))) page[k] = v;
  }
  const accent = q.get("accent");
  const look: SignInLook = {
    name: q.get("name") ?? brand?.name ?? null,
    subtitle: q.get("subtitle") ?? brand?.subtitle ?? null,
    logo: null,
    // The organisation's own logo, as the sign-in page shows it once it is set.
    logoUrl: brand?.logo ?? null,
    accentColor: accent && /^#[0-9a-f]{6}$/i.test(accent) ? accent.toLowerCase() : (brand?.accentColor ?? null),
    supportContact: brand?.supportContact ?? null,
    // The installation's theme unless another is tried.
    theme: q.get("theme") ?? served,
    // The texts tried are in the language the gallery is shown in.
    language: lang,
    page,
  };
  const organisation = q.get("org") ?? t("Example organization");
  const none = () => undefined;
  return (
    <SignInPreview value={{ brand: look }}>
      <Step key={screen} screen={screen} organisation={organisation} none={none} />
    </SignInPreview>
  );
}

function Step({ screen, organisation, none }: { screen: Screen; organisation: string; none: () => void }) {
  const { t } = useI18n();
  switch (screen) {
    case "signin":
    case "other":
    case "error":
    case "ended":
    case "sso":
    case "keyfirst":
      return (
        <SignInStep
          methods={
            screen === "sso"
              ? { ...METHODS, sso: { enabled: true, tenantRequired: false } }
              : screen === "keyfirst"
                ? { password: { enabled: false, forgotPassword: false }, sso: { enabled: false, tenantRequired: false }, keyFirst: true }
                : METHODS
          }
          notice={screen === "ended" ? t("Your session ended. Sign in again to go on.") : null}
          otherOpen={screen === "other"}
          email={screen === "error" ? EMAIL : ""}
          error={screen === "error" ? t("E-mail or password is wrong, or there were too many attempts. Wait a few minutes and try again.") : null}
          wrongPassword={screen === "error"}
          onSubmit={none}
          onForgot={none}
          onSso={none}
          onKey={none}
        />
      );
    case "code":
    case "codewrong":
    case "codeended":
    case "recovery":
      return (
        <SecondFactorStep
          email={EMAIL}
          methods={["totp", "recovery"]}
          mode={screen === "recovery" ? "recovery" : "totp"}
          code={screen === "codewrong" || screen === "codeended" ? "482913" : ""}
          error={
            screen === "codewrong"
              ? t("The code is wrong. Check that your phone's time is correct.")
              : screen === "codeended"
                ? t("Too many wrong codes. For your safety, sign in again from the start.")
                : null
          }
          ended={screen === "codeended"}
          onSubmit={none}
          onMode={none}
          onRestart={none}
        />
      );
    case "setup2fa":
      return <SetupStep postponable due={new Date(Date.now() + 7 * 864e5).toLocaleDateString()} onTotp={none} onLater={none} onRestart={none} />;
    case "totp":
      return <TotpEnrolmentView setup={{ secret: "KM3U 7AX7 IFAP BH2V 42FY FM62 7CL5 Y3EQ", uri: "", qrSvg: sampleQr }} busy={false} error={null} onConfirm={none} onBack={none} />;
    case "codes":
      return <RecoveryCodesView codes={CODES} onDone={async () => undefined} />;
    case "codesleft":
      return <CodesLeftStep left={3} onContinue={none} />;
    case "forgot":
      return <ForgotStep onSubmit={none} onBack={none} />;
    case "sent":
      return <ForgotSentStep email={EMAIL} onResend={none} onBack={none} />;
    case "reset":
    case "typed":
      return <SetPasswordStep purpose="reset" email={EMAIL} organisation={organisation} initial={screen === "typed" ? "a long walk by the river" : ""} onSubmit={none} onBack={none} />;
    case "invite":
      return <SetPasswordStep purpose="invite" email={EMAIL} organisation={organisation} onSubmit={none} onBack={none} />;
    case "expired":
      return <LinkInvalidStep forgotPassword onNew={none} onBack={none} />;
  }
}
