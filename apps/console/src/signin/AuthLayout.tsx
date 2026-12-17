/**
 * The frame of every sign-in step, in the designer's sign-in layout and the same as the classic console's: the texts
 * beside the form (the installation's sign-in page, else the product's own), one card with the step, help, "Powered
 * by" and the language, and the installation's picture with a greeting. On phones the texts and a small picture
 * head the page and the card rises from the bottom. Every image is the installation's and optional: without them the
 * page is complete (two columns, no background). The texts are the installation's in the person's language, else the
 * console's own in it (signInPageTexts): never two languages on one page. The installation's mark stays when the
 * organisation has its own name or logo: those head the card, as a tenant's brand on a product's sign-in page.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { signInPageTexts, type SignInBrand, type SignInPage } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { IconTile } from "@m-ai-a/ui/components/icon-tile";
import { useI18n } from "@m-ai-a/ui/i18n";
import { setBrandAccent, setThemeName } from "@m-ai-a/ui/lib/theme";
import { cn } from "@m-ai-a/ui/lib/utils";
import { ChevronLeft } from "lucide-react";
import { brandLogos, brandName, useTabIcon } from "../brand";
import { useThemeChoice } from "../prefs";
import { api } from "../session/api";
import { PrefsMenu } from "../shell/PrefsMenu";
import { SupportLine } from "../shell/SupportLine";

/**
 * The sign-in brand with the installation's page (texts and images, null = not shown) and theme, which servers from
 * 1.0.51 add; the gallery tries any part of the page.
 */
export type SignInLook = Omit<SignInBrand, "page" | "theme"> & { page?: Partial<SignInPage>; theme?: string | null };

/**
 * The landmark of the step's card: the page's `main`, or a `section` when the sign-in covers the console's own pages
 * (SignInAgain), whose page already has its main.
 */
const CardLandmark = React.createContext<"main" | "section">("main");
export const SignInOverPage = ({ children }: { children: React.ReactNode }) => <CardLandmark.Provider value="section">{children}</CardLandmark.Provider>;

/** The gallery's stand-in for the server's brand, to show every step with or without the installation's images. */
const Preview = React.createContext<{ brand: SignInLook; returning: boolean } | null>(null);
export const SignInPreview = Preview.Provider;

export function useSignInBrand() {
  return useQuery({ queryKey: ["auth", "brand"], queryFn: () => api<SignInBrand>("/auth/brand"), staleTime: 60_000 });
}

/** Where this browser keeps that someone signed in here before (only that: no name or address), as the classic console. */
export const RETURNING_KEY = "m-ai-a-admin-returning";
function returningHere(): boolean {
  try {
    return localStorage.getItem(RETURNING_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * The logo beside the name, drawn as it comes (a mark with its own shape): the first of `sources` that loads (the
 * organisation's, then the installation's mark, brandLogos). Without one, nothing: the name stands alone and the
 * layout closes up (no letter in a box).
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

/**
 * The service and "Powered by" logos on a dark page: inverted, their hues kept, as the classic console does, until
 * the installation can give a dark variant of each.
 */
const INVERT_IN_DARK = "dark:hue-rotate-180 dark:invert";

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
  /** The step's picture: an icon on a soft square, the brand's, green when done, amber for a warning. */
  icon?: React.ReactNode;
  tone?: "brand" | "success" | "warning";
  /** The greeting beside the installation's picture; else a welcome (back, for a browser that signed in before). */
  bubble?: string;
  /** A wider card (the QR code, the recovery codes). */
  wide?: boolean;
}

export function AuthLayout({ title, description, back, icon, tone = "brand", bubble, wide = false, children }: StepHead & { children: React.ReactNode }) {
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
  const returning = preview ? preview.returning : returningHere();

  const Card = React.useContext(CardLandmark);
  const titleId = React.useId();
  const titleRef = React.useRef<HTMLHeadingElement>(null);
  // Each step moves focus to its title, so a screen reader hears where it is, unless the step put it in its field
  // (the e-mail, the key), as sign-in pages do.
  const cardRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && cardRef.current?.contains(active)) return;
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
  const mark = installationMark ? (
    <div className="flex items-center gap-3">
      <PageImage src={page.logo!} alt={page.logoName ? "" : brandName({ page })} className="h-8 w-auto max-w-50 md:h-10" onMissing={() => setLogoMissing(true)} />
      {page.logoName ? <span className="font-heading text-2xl font-bold text-heading md:text-3xl">{page.logoName}</span> : null}
    </div>
  ) : (
    <div className="flex items-center gap-3">
      <BrandMark sources={brandLogos({ logoUrl: brand?.logoUrl })} alt={orgLogoAlt} />
      <div className="leading-tight">
        <div className="font-heading text-lg font-bold text-heading">{name}</div>
        <div className="text-sm text-muted-foreground">{t("Admin console")}</div>
      </div>
    </div>
  );
  const organisation =
    installationMark && own ? (
      <div data-organisation="" className="mb-5 flex items-center gap-2.5 font-heading text-lg font-bold text-heading">
        <BrandMark sources={brandLogos({ logoUrl: brand?.logoUrl })} className="h-9 w-auto max-w-40" alt={orgLogoAlt} onMissing={() => setOrgLogoMissing(true)} />
        {brand?.name ? <span className="min-w-0 break-words">{brand.name}</span> : null}
      </div>
    ) : null;
  const powered = page.poweredByName || page.poweredByLogo;
  const [poweredLogoMissing, setPoweredLogoMissing] = React.useState(false);

  return (
    <div
      className={cn(
        "relative min-h-svh bg-background md:grid md:items-center md:gap-x-12 md:gap-y-5 md:px-10 md:py-9",
        // The installation's picture in light (it is drawn for a light page), else a soft glow of the primary colour.
        page.background
          ? "bg-(image:--signin-background) bg-no-repeat max-md:bg-size-[150%_auto] max-md:bg-top-right md:bg-size-[auto_100%] md:bg-right dark:bg-(image:--glow-fill) dark:bg-auto"
          : "bg-(image:--glow-fill)",
        "md:grid-cols-[minmax(0,1fr)_minmax(--spacing(90),--spacing(105))]",
        mascot
          ? "xl:grid-cols-[minmax(0,1fr)_minmax(--spacing(95),--spacing(110))_minmax(0,1fr)] xl:gap-14 xl:px-14 xl:py-10"
          : "xl:grid-cols-[minmax(0,1fr)_minmax(--spacing(95),--spacing(110))] xl:gap-20 xl:py-10 xl:ps-14 xl:pe-[12%]",
      )}
      style={page.background ? ({ "--signin-background": cssUrl(page.background) } as React.CSSProperties) : undefined}
    >
      <header className="flex flex-col px-5.5 pt-5.5 pb-8.5 md:col-start-1 md:row-start-1 md:self-stretch md:p-0 md:py-1">
        {mark}
        <div className={cn("mt-4.5 md:my-auto md:max-w-100", mascot && "max-w-[64%]")}>
          <Badge variant="eyebrow" className="max-w-full">
            {/* A long line wraps inside the label (phones, large text) instead of running past it. */}
            <span className="whitespace-normal">{brand?.subtitle ?? t("Admin console")}</span>
          </Badge>
          <p className="mt-2.5 font-heading text-xl font-bold text-heading max-md:leading-tight md:mt-4.5 md:text-4xl">{texts.title ?? t("Manage your digital assistant")}</p>
          <p className="mt-3 hidden text-lg text-foreground md:block">{texts.text ?? t("Sign in to set up the assistant and follow its work.")}</p>
        </div>
        {/* The service's logo is decorative, as in the classic console: the mark's name (logoName) is not its name. */}
        {texts.serviceText || page.serviceLogo ? (
          <p className="hidden items-center gap-3.5 text-sm text-muted-foreground md:flex">
            {page.serviceLogo ? <PageImage src={page.serviceLogo} alt="" className={cn("h-6.5 w-auto max-w-40", INVERT_IN_DARK)} /> : null}
            {texts.serviceText ? <span>{texts.serviceText}</span> : null}
          </p>
        ) : null}
      </header>

      <Card
        aria-labelledby={titleId}
        className="relative -mt-4.5 flex flex-col items-center rounded-t-2xl bg-card px-5.5 pt-7.5 pb-8.5 shadow-sm md:col-start-2 md:row-span-2 md:row-start-1 md:mt-0 md:rounded-2xl md:px-9.5 md:pt-10 md:pb-7 md:shadow-xl xl:row-span-1"
      >
        <div ref={cardRef} className={cn("w-full", wide ? "max-w-120" : "max-w-100")}>
          {organisation}
          {back ? (
            <Button wrap type="button" variant="link" size="inline" className="mb-4.5" onClick={back.onClick}>
              <ChevronLeft aria-hidden="true" />
              {back.label ?? t("Back to sign-in")}
            </Button>
          ) : null}
          {icon ? (
            <IconTile tone={tone} className="mb-4">
              {icon}
            </IconTile>
          ) : null}
          <h1 ref={titleRef} id={titleId} tabIndex={-1} className="font-heading text-2xl font-bold text-heading outline-none md:text-3xl">
            {title}
          </h1>
          {description ? <p className="mt-1.5 text-base text-muted-foreground">{description}</p> : null}
          <div className="mt-6">{children}</div>
        </div>
        <footer className={cn("mt-6.5 flex w-full flex-col gap-3 border-t pt-4.5", wide ? "max-w-120" : "max-w-100")}>
          <SupportLine contact={brand?.supportContact ?? null} />
          <div className={cn("flex items-center gap-3 max-md:flex-col-reverse", powered ? "justify-between" : "justify-end max-md:justify-center")}>
            {powered ? (
              <p className="flex min-w-0 items-center gap-2 text-xs whitespace-nowrap text-muted-foreground">
                {t("Powered by")}
                {page.poweredByLogo && !poweredLogoMissing ? (
                  <PageImage src={page.poweredByLogo} alt={page.poweredByName ?? ""} className={cn("h-3.75 w-auto max-w-36 min-w-0 object-contain object-left", INVERT_IN_DARK)} onMissing={() => setPoweredLogoMissing(true)} />
                ) : (
                  <span>{page.poweredByName}</span>
                )}
              </p>
            ) : null}
            <PrefsMenu look="field" />
          </div>
        </footer>
      </Card>

      {mascot ? (
        <div
          aria-hidden="true"
          className="absolute end-[4%] top-16.5 w-[32%] max-w-40 md:relative md:end-auto md:top-auto md:col-start-1 md:row-start-2 md:mt-16 md:w-[min(70%,--spacing(57.5))] md:max-w-none md:self-start xl:col-start-3 xl:row-start-1 xl:mt-15 xl:w-[min(100%,--spacing(75))] xl:self-center xl:justify-self-center"
        >
          <p className="absolute -top-[16%] start-[34%] hidden rounded-xl rounded-es-xs bg-card px-4.5 py-3 text-base font-semibold whitespace-nowrap text-heading shadow-lg md:block xl:-top-[15%] xl:-start-[12%]">
            {bubble ?? (returning ? t("Welcome back!") : t("Welcome!"))}
          </p>
          <PageImage src={mascot} alt="" className="block h-auto w-full" onMissing={() => setMascotMissing(true)} />
        </div>
      ) : null}
    </div>
  );
}
