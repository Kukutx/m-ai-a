/** The frame of every sign-in step: the organisation's brand, one card, help, language and theme. */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { SignInBrand } from "@m-ai-a/protocol";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { useI18n } from "@m-ai-a/ui/i18n";
import { setBrandAccent } from "@m-ai-a/ui/lib/theme";
import { useThemeChoice } from "../prefs";
import { api } from "../session/api";
import { PrefsMenu } from "../shell/PrefsMenu";
import { SupportLine } from "../shell/SupportLine";

export function useSignInBrand() {
  return useQuery({ queryKey: ["auth", "brand"], queryFn: () => api<SignInBrand>("/auth/brand"), staleTime: 60_000 });
}

export function BrandMark({ name, logoUrl, className = "size-10" }: { name: string; logoUrl?: string | null; className?: string }) {
  if (logoUrl) return <img src={logoUrl} alt="" className={`${className} rounded-md border bg-background object-contain p-0.5`} />;
  return (
    <span aria-hidden="true" className={`${className} grid place-items-center rounded-md bg-primary text-base font-semibold text-primary-foreground`}>
      {name.trim().charAt(0).toUpperCase() || "M"}
    </span>
  );
}

/** True until the first sign-in screen of this page load has opened. */
let firstScreen = true;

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
  React.useEffect(() => setBrandAccent(accent, theme), [accent, theme]);
  const titleRef = React.useRef<HTMLDivElement>(null);
  // A later step moves focus to its own title, so a screen reader hears where it is; the first screen of the page
  // leaves it in the field that took it (the e-mail), as sign-in pages do.
  React.useEffect(() => {
    const keep = firstScreen && document.activeElement instanceof HTMLInputElement;
    firstScreen = false;
    if (!keep) titleRef.current?.focus();
  }, [title]);
  React.useEffect(() => {
    document.title = `${title} · ${name}`;
  }, [title, name]);

  return (
    <div className="flex min-h-svh flex-col bg-muted/40">
      <header className="flex items-center justify-end p-3 sm:p-4">
        <PrefsMenu />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pb-10 sm:items-center">
        <div className={`flex w-full flex-col gap-6 ${wide ? "max-w-lg" : "max-w-sm"}`}>
          <div className="flex items-center gap-3 self-center">
            <BrandMark name={name} logoUrl={brand?.logoUrl} />
            <div className="leading-tight">
              <div className="font-semibold">{name}</div>
              <div className="text-sm text-muted-foreground">{brand?.subtitle ?? t("Admin console")}</div>
            </div>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>
                <h1 ref={titleRef} tabIndex={-1} className="text-xl outline-none">
                  {title}
                </h1>
              </CardTitle>
              {description ? <CardDescription>{description}</CardDescription> : null}
            </CardHeader>
            {/* Long labels on large text (130 %, phones) wrap inside the button instead of running past its edges. */}
            <CardContent className="[&_[data-slot=button]]:h-auto [&_[data-slot=button]]:min-h-9 [&_[data-slot=button]]:text-center [&_[data-slot=button]]:whitespace-normal">
              {children}
            </CardContent>
          </Card>
          <SupportLine contact={brand?.supportContact ?? null} className="text-center" />
        </div>
      </main>
    </div>
  );
}
