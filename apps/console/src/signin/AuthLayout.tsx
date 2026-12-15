/** The frame of every sign-in step: the organisation's brand, one card, help, language and theme. */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { SignInBrand } from "@m-ai-a/protocol";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { useI18n } from "@m-ai-a/ui/i18n";
import { setBrandAccent, setThemeName } from "@m-ai-a/ui/lib/theme";
import { useThemeChoice } from "../prefs";
import { api } from "../session/api";
import { PrefsMenu } from "../shell/PrefsMenu";
import { SupportLine } from "../shell/SupportLine";

export function useSignInBrand() {
  return useQuery({ queryKey: ["auth", "brand"], queryFn: () => api<SignInBrand>("/auth/brand"), staleTime: 60_000 });
}

/**
 * The organisation's logo beside its name (Settings, branding), drawn as it comes: a mark with its own shape.
 * Without one, nothing: the name stands alone and the layout closes up (no letter in a box).
 */
export function BrandMark({ logoUrl, className = "size-10" }: { logoUrl?: string | null; className?: string }) {
  if (!logoUrl) return null;
  return <img src={logoUrl} alt="" className={`${className} shrink-0 object-contain`} />;
}

export function AuthLayout({
  title,
  description,
  children,
  wide = false,
}: {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const { t } = useI18n();
  const brand = useSignInBrand().data;
  const name = brand?.name ?? "m-ai-a";
  const [theme] = useThemeChoice();
  const accent = brand?.accentColor ?? null;
  const themeName = (brand as { theme?: string | null } | undefined)?.theme;
  React.useEffect(() => setThemeName(themeName), [themeName]);
  React.useEffect(() => setBrandAccent(accent, theme), [accent, theme]);
  const titleRef = React.useRef<HTMLDivElement>(null);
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

  return (
    <div className="flex min-h-svh flex-col bg-background">
      <header className="flex items-center justify-end p-3 sm:p-4">
        <PrefsMenu />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pb-10 sm:items-center">
        <div className={`flex w-full flex-col gap-6 ${wide ? "max-w-lg" : "max-w-sm"}`}>
          <div className="flex items-center gap-3 self-center">
            <BrandMark logoUrl={brand?.logoUrl} />
            <div className={brand?.logoUrl ? "leading-tight" : "text-center leading-tight"}>
              <div className="font-heading text-lg font-bold text-heading">{name}</div>
              <div className="text-sm text-muted-foreground">{brand?.subtitle ?? t("Admin console")}</div>
            </div>
          </div>
          <Card ref={cardRef}>
            <CardHeader>
              <CardTitle>
                <h1 ref={titleRef} tabIndex={-1} className="text-xl outline-none">
                  {title}
                </h1>
              </CardTitle>
              {description ? <CardDescription>{description}</CardDescription> : null}
            </CardHeader>
            {/* Long labels on large text (130 %, phones) wrap inside the button instead of running past its edges. */}
            <CardContent>
              {children}
            </CardContent>
          </Card>
          <SupportLine contact={brand?.supportContact ?? null} className="text-center" />
        </div>
      </main>
    </div>
  );
}
