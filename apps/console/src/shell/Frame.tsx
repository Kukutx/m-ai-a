/**
 * The installation's frame (1.0.55): a band on top, the console in a box on a background picture, a footer, while the
 * frame is on (GET /v1/admin/me: `brand.frame`); never on the sign-in pages. Its look is the shared stylesheet
 * @m-ai-a/tokens/frame.css, the classic console's too (lib/frame.js there draws the same markup): this file sets
 * <html data-console-frame="app"> and its variables, and draws the band and the footer around AppShell's box.
 */
import * as React from "react";
import type { ConsoleFrameShown } from "@m-ai-a/protocol";
import { useI18n } from "@m-ai-a/ui/i18n";

export type Frame = ConsoleFrameShown;

const ATTRIBUTE = "data-console-frame";
const VARS = ["--cf-band-color", "--cf-band-color-fg", "--cf-picture", "--cf-picture-dark", "--cf-picture-w"] as const;
const HEX = /^#[0-9a-f]{6}$/;
/** The server's own addresses of the frame's pictures (GET /auth/frame/{slot}): nothing else goes into url(). */
const IMAGE = /^\/auth\/frame\/[a-z0-9-]+\?v=[\w-]+$/;
const TEXT_MAX = { bandLogoName: 60, bandLogo2Name: 60, footerText: 120, footerLogoName: 60, legalName: 200 } as const;

/** Only the known fields, each of the right shape, as the classic console reads them; null when off or unknown. */
export function cleanFrame(f: unknown): Frame | null {
  if (!f || typeof f !== "object") return null;
  const r = f as Record<string, unknown>;
  if (r.enabled !== true) return null;
  const text = (k: keyof typeof TEXT_MAX) => {
    const v = r[k];
    return typeof v === "string" && v.trim() && v.length <= TEXT_MAX[k] ? v.trim() : null;
  };
  const image = (k: string) => (typeof r[k] === "string" && IMAGE.test(r[k] as string) ? (r[k] as string) : null);
  const color = typeof r.bandColor === "string" ? r.bandColor.trim().toLowerCase() : "";
  const w = r.backgroundWidth;
  const out: Frame = {
    enabled: true,
    bandColor: HEX.test(color) ? color : null,
    background: image("background"),
    backgroundDark: image("backgroundDark"),
    backgroundWidth: typeof w === "number" && Number.isInteger(w) && w >= 40 && w <= 4000 ? w : null,
    bandLogo: image("bandLogo"),
    bandLogoName: text("bandLogoName"),
    bandLogo2: image("bandLogo2"),
    bandLogo2Name: text("bandLogo2Name"),
    footerText: text("footerText"),
    footerLogo: image("footerLogo"),
    footerLogoName: text("footerLogoName"),
    legalName: text("legalName"),
  };
  // A logo is shown only with its name, read out in its place.
  if (!out.bandLogoName) out.bandLogo = null;
  if (!out.bandLogo2Name) out.bandLogo2 = null;
  if (!out.footerLogoName) out.footerLogo = null;
  return out;
}

/**
 * The variables the frame sets on <html>. A band colour of the frame's own carries the text colour frame.css keeps
 * for it (--cf-on-band): the server accepts a band colour only when that text reads on it (4.5:1).
 */
export function frameVars(frame: Frame): Partial<Record<(typeof VARS)[number], string>> {
  const vars: Partial<Record<(typeof VARS)[number], string>> = {};
  if (frame.bandColor) {
    vars["--cf-band-color"] = frame.bandColor;
    vars["--cf-band-color-fg"] = "var(--cf-on-band)";
  }
  if (frame.background) vars["--cf-picture"] = `url("${frame.background}")`;
  if (frame.backgroundDark) vars["--cf-picture-dark"] = `url("${frame.backgroundDark}")`;
  if (frame.backgroundWidth) vars["--cf-picture-w"] = `${frame.backgroundWidth}px`;
  return vars;
}

/** Sets the frame's attribute and variables on <html> while mounted with a frame, and takes them away after. */
export function useFrameRoot(frame: Frame | null): void {
  const key = frame ? JSON.stringify(frameVars(frame)) : null;
  React.useEffect(() => {
    if (key === null) return;
    const root = document.documentElement;
    const vars = JSON.parse(key) as Record<string, string>;
    root.setAttribute(ATTRIBUTE, "app");
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    return () => {
      root.removeAttribute(ATTRIBUTE);
      for (const k of VARS) root.style.removeProperty(k);
    };
  }, [key]);
}

/** A picture of the frame, left out when it does not load. */
function FrameImage({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => setFailed(false), [src]);
  if (failed) return null;
  return <img src={src} alt={alt} decoding="async" className={className} onError={() => setFailed(true)} />;
}

/**
 * The band: the organisation's mark and name (as the console names itself, brandName), the subtitle, and the frame's
 * logos. `mark`: the first of the pictures that loads, none without them.
 */
export function FrameBand({ frame, name, subtitle, marks }: { frame: Frame; name: string; subtitle: string; marks: readonly string[] }) {
  const [tried, setTried] = React.useState(0);
  const key = marks.join("\n");
  React.useEffect(() => setTried(0), [key]);
  const mark = marks[tried];
  const logos = [
    frame.bandLogo && frame.bandLogoName ? { src: frame.bandLogo, alt: frame.bandLogoName } : null,
    frame.bandLogo2 && frame.bandLogo2Name ? { src: frame.bandLogo2, alt: frame.bandLogo2Name } : null,
  ].filter((l): l is { src: string; alt: string } => l !== null);
  return (
    <header className="cf-band" data-frame="band">
      <div className="cf-org">
        {mark ? <img key={mark} src={mark} alt="" decoding="async" className="cf-org-mark" onError={() => setTried((n) => n + 1)} /> : null}
        <span className="cf-org-text">
          <span className="cf-org-name">{name}</span>
          {subtitle ? <span className="cf-org-sub">{subtitle}</span> : null}
        </span>
      </div>
      {logos.length ? (
        <div className="cf-logos">
          {logos.map((l) => (
            <FrameImage key={l.src} src={l.src} alt={l.alt} />
          ))}
        </div>
      ) : null}
    </header>
  );
}

let version: Promise<string | null> | null = null;
/** The server's version, for the footer: read once from the public readiness check, as the classic console does. */
export function serverVersion(): Promise<string | null> {
  version ??= fetch("/readyz")
    .then((r) => r.json() as Promise<{ version?: unknown }>)
    .then((j) => (typeof j.version === "string" ? j.version : null))
    .catch(() => null);
  return version;
}

/**
 * The footer: the frame's text and logo, then the server's version, the vendor's legal name and "Powered by" with the
 * maker's name (the sign-in page's settings).
 */
export function FrameFooter({ frame, poweredBy }: { frame: Frame; poweredBy: string | null }) {
  const { t } = useI18n();
  const [v, setV] = React.useState<string | null>(null);
  React.useEffect(() => {
    let on = true;
    void serverVersion().then((n) => on && setV(n));
    return () => {
      on = false;
    };
  }, []);
  const main = frame.footerText || (frame.footerLogo && frame.footerLogoName);
  return (
    <footer className="cf-foot" data-frame="foot">
      {main ? (
        <p className="cf-foot-main">
          {frame.footerText ? <span>{frame.footerText}</span> : null}
          {frame.footerLogo && frame.footerLogoName ? <FrameImage src={frame.footerLogo} alt={frame.footerLogoName} /> : null}
        </p>
      ) : null}
      {v || frame.legalName || poweredBy ? (
        <p className="cf-foot-meta">
          {v ? <span className="cf-version">{t("Version {0}", v)}</span> : null}
          {frame.legalName ? <span>{`© ${frame.legalName}`}</span> : null}
          {poweredBy ? <span>{`${t("Powered by")} ${poweredBy}`}</span> : null}
        </p>
      ) : null}
    </footer>
  );
}

/** On a phone the bar at the top is the band: the frame's first logo at its end (frame.css shows it there only). */
export function FrameBarLogo({ frame }: { frame: Frame | null }) {
  if (!frame?.bandLogo || !frame.bandLogoName) return null;
  return <FrameImage src={frame.bandLogo} alt={frame.bandLogoName} className="cf-bar-logo" />;
}
