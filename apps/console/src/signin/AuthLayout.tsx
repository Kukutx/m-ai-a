/**
 * The frame of every sign-in step, the same as the classic console's: the installation's texts (else the product's own)
 * beside the form's card, and the installation's picture on an evenly tinted panel (its background fills the panel only
 * where there is no picture); "Powered by", the language and help at the foot of the card. Where each part stands and
 * how large it is: signin.css. Every image is
 * the installation's and optional: without them the page is complete (the texts and the form side by side). The texts
 * are the installation's in the person's language, else the console's own in it (signInPageTexts): never two languages
 * on one page. The installation's mark stays when the organisation has its own name or logo: those head the card, as a
 * tenant's brand on a product's sign-in page.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { SignInBrand, SignInPage } from "@m-ai-a/protocol";
import { signInPageTexts } from "@m-ai-a/protocol/sign-in-texts";
import { Button } from "@m-ai-a/ui/components/button";
import { useI18n } from "@m-ai-a/ui/i18n";
import { setBrandAccent, setThemeName } from "@m-ai-a/ui/lib/theme";
import { ChevronLeft } from "lucide-react";
import { brandLogos, brandMarks, brandName, useTabIcon } from "../brand";
import { useThemeChoice } from "../prefs";
import { api } from "../session/api";
import { PrefsMenu } from "../shell/PrefsMenu";
import { SupportLine } from "../shell/SupportLine";

/**
 * The sign-in brand with the installation's page (texts and images, null = not shown) and theme, which servers from
 * 1.0.51 add; the gallery tries any part of the page.
 */
export type SignInLook = Omit<SignInBrand, "page" | "theme"> & { page?: Partial<SignInPage>; theme?: string | null };

/** The gallery's stand-in for the server's brand, to show every step with or without the installation's images. */
const Preview = React.createContext<{ brand: SignInLook } | null>(null);
export const SignInPreview = Preview.Provider;

export function useSignInBrand() {
  return useQuery({ queryKey: ["auth", "brand"], queryFn: () => api<SignInBrand>("/auth/brand"), staleTime: 60_000 });
}

/**
 * The logo beside the name, drawn as it comes (a mark with its own shape): the first of `sources` that loads (the
 * organisation's, the installation's mark, the product's: brandLogos, brandMarks). With none, nothing: the name stands
 * alone and the layout closes up (no letter in a box).
 */
export function BrandMark({ sources, className = "size-10", alt = "", onMissing }: { sources: readonly string[]; className?: string; alt?: string; onMissing?: () => void }) {
  const [failed, setFailed] = React.useState(0);
  const key = sources.join("\n");
  React.useEffect(() => setFailed(0), [key]);
  const src = sources[failed];
  if (!src) return null;
  return (
    <img
      key={src}
      src={src}
      alt={alt}
      className={`${className} shrink-0 object-contain`}
      onError={() => {
        if (failed + 1 >= sources.length) onMissing?.();
        setFailed((n) => n + 1);
      }}
    />
  );
}

/** In dark, the service's and "Powered by" logos stand on a white plate, the page they were drawn for, as in the classic console. */
const PLATE_IN_DARK = "dark:rounded-xs dark:bg-white dark:ring-4 dark:ring-white";

/** An installation's image: one that does not load is left out (with what belongs to it, through `onMissing`). */
function PageImage({ src, alt, className, onMissing }: { src: string; alt: string; className?: string; onMissing?: () => void }) {
  const [missing, setMissing] = React.useState(false);
  React.useEffect(() => setMissing(false), [src]);
  if (missing) return null;
  return (
    <img
      src={src}
      alt={alt}
      decoding="async"
      className={className}
      onError={() => {
        setMissing(true);
        onMissing?.();
      }}
    />
  );
}

/** A picture's address for a CSS variable, quotes, backslashes and control characters taken out (an address on this server). */
const cssUrl = (src: string) => `url("${src.replace(/["\\\u0000-\u001f\u007f]/g, "")}")`;

export interface StepHead {
  /** The step's heading, the page's h1. */
  title: string;
  /** What to do, under the heading. */
  description?: React.ReactNode;
  /** "Back to sign-in" (or its own words) above the heading. */
  back?: { label?: string; onClick: () => void };
}

export function AuthLayout({ title, description, back, children }: StepHead & { children: React.ReactNode }) {
  const { t, lang } = useI18n();
  const preview = React.useContext(Preview);
  const live = useSignInBrand().data as SignInLook | undefined;
  const brand = preview?.brand ?? live;
  const page = brand?.page ?? {};
  const name = brandName(brand);
  const texts = signInPageTexts(page, brand?.language, lang);
  useTabIcon(brand ? brandLogos(brand) : []);
  const [theme] = useThemeChoice();
  const accent = brand?.accentColor ?? null;
  const themeName = brand?.theme;
  React.useEffect(() => setThemeName(themeName ?? undefined), [themeName]);
  React.useEffect(() => setBrandAccent(accent, theme), [accent, theme]);
  const [mascotMissing, setMascotMissing] = React.useState(false);
  React.useEffect(() => setMascotMissing(false), [page.mascot]);
  const mascot = page.mascot && !mascotMissing ? page.mascot : null;

  const titleId = React.useId();
  const titleRef = React.useRef<HTMLHeadingElement>(null);
  // Each step moves focus to its title, so a screen reader hears where it is, unless the step put it in its field
  // (the e-mail, the key) or, where a passkey is the first way, on its button, as sign-in pages do.
  const cardRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const active = document.activeElement;
    if ((active instanceof HTMLInputElement || active?.id === "signin-passkey") && cardRef.current?.contains(active)) return;
    titleRef.current?.focus();
  }, [title]);
  React.useEffect(() => {
    document.title = `${title} · ${name}`;
  }, [title, name]);

  // The mark above the texts: the installation's logo (with its name) when it has one, else the organisation's own name
  // and logo, else the product's. The organisation's own name and logo then head the card instead.
  const [orgLogoMissing, setOrgLogoMissing] = React.useState(false);
  React.useEffect(() => setOrgLogoMissing(false), [brand?.logoUrl]);
  const orgLogo = brand?.logoUrl && !orgLogoMissing ? brand.logoUrl : null;
  const own = !!(orgLogo || brand?.name);
  // An organisation's logo without its name says what it is; with the name beside it, it is decoration.
  const orgLogoAlt = brand?.name ? "" : t("Organization logo");
  const [logoMissing, setLogoMissing] = React.useState(false);
  React.useEffect(() => setLogoMissing(false), [page.logo]);
  const installationMark = !!page.logo && !logoMissing;
  // What the console is, said once: under the organisation's or product's name in its mark, else as a line of text
  // above the heading (the installation's mark names the service, not the console).
  const subtitle = brand?.subtitle ?? t("Admin console");
  const mark = installationMark ? (
    <div className="signin-mark">
      <PageImage src={page.logo!} alt={page.logoName ? "" : brandName({ page })} onMissing={() => setLogoMissing(true)} />
      {page.logoName ? <span className="signin-mark-name font-heading font-bold text-heading">{page.logoName}</span> : null}
    </div>
  ) : (
    <div className="signin-product">
      <BrandMark sources={orgLogo ? [orgLogo] : brandMarks(null)} className="" alt={orgLogo ? orgLogoAlt : ""} onMissing={() => setOrgLogoMissing(true)} />
      <div>
        <div className="font-heading font-bold text-heading">{name}</div>
        <div className="font-medium text-muted-foreground">{subtitle}</div>
      </div>
    </div>
  );
  const organisation =
    installationMark && own ? (
      <div data-organisation="" className="signin-organisation font-heading text-lg font-bold text-heading">
        <BrandMark sources={brandLogos({ logoUrl: brand?.logoUrl })} className="" alt={orgLogoAlt} onMissing={() => setOrgLogoMissing(true)} />
        {brand?.name ? <span className="min-w-0">{brand.name}</span> : null}
      </div>
    ) : null;
  const powered = page.poweredByName || page.poweredByLogo;
  const [poweredLogoMissing, setPoweredLogoMissing] = React.useState(false);

  return (
    <main
      className="signin-page"
      data-panel={mascot || page.background ? "" : undefined}
      data-picture={mascot ? "" : undefined}
      data-background={page.background ? "" : undefined}
      style={page.background ? ({ "--signin-background": cssUrl(page.background) } as React.CSSProperties) : undefined}
    >
      <header className="signin-intro">
        {mark}
        <div className="signin-text">
          {installationMark ? <p className="signin-eyebrow font-semibold text-primary">{subtitle}</p> : null}
          <p className="signin-title font-heading font-bold text-heading">{texts.title ?? t("Manage your digital assistant")}</p>
          <p className="signin-lead text-foreground">{texts.text ?? t("Sign in to set up the assistant and follow its work.")}</p>
        </div>
        {/* The service's logo is decorative, as in the classic console: the mark's name (logoName) is not its name. */}
        {texts.serviceText || page.serviceLogo ? (
          <p className="signin-service text-muted-foreground">
            {page.serviceLogo ? <PageImage src={page.serviceLogo} alt="" className={PLATE_IN_DARK} /> : null}
            {texts.serviceText ? <span>{texts.serviceText}</span> : null}
          </p>
        ) : null}
      </header>

      <section aria-labelledby={titleId} className="signin-form border bg-card shadow-sm">
        <div ref={cardRef} className="signin-card">
          {organisation}
          {back ? (
            <div className="signin-back">
              <Button wrap type="button" variant="link" size="line" onClick={back.onClick}>
                <ChevronLeft aria-hidden="true" />
                {back.label ?? t("Back to sign-in")}
              </Button>
            </div>
          ) : null}
          <h1 ref={titleRef} id={titleId} tabIndex={-1} className="signin-step font-heading font-bold text-heading outline-none">
            {title}
          </h1>
          {description ? <p className="signin-sub text-muted-foreground">{description}</p> : null}
          <div className="signin-body">{children}</div>
        </div>
        <footer className="signin-foot border-t">
          <SupportLine contact={brand?.supportContact ?? null} />
          <div className="signin-foot-row">
            {powered ? (
              <p className="signin-powered text-muted-foreground">
                {t("Powered by")}
                {page.poweredByLogo && !poweredLogoMissing ? (
                  <PageImage src={page.poweredByLogo} alt={page.poweredByName ?? ""} className={PLATE_IN_DARK} onMissing={() => setPoweredLogoMissing(true)} />
                ) : (
                  <span>{page.poweredByName}</span>
                )}
              </p>
            ) : null}
            <PrefsMenu look="field" />
          </div>
        </footer>
      </section>

      {/* Decoration: a picture that does not load gives way to the background, or takes the panel away. */}
      {mascot || page.background ? (
        <div aria-hidden="true" className="signin-panel">
          {mascot ? <PageImage src={mascot} alt="" onMissing={() => setMascotMissing(true)} /> : null}
        </div>
      ) : null}
    </main>
  );
}
