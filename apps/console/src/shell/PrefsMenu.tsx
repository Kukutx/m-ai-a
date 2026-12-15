/** Language and light/dark, before and after signing in. */
import { ChevronDown, Globe, Languages } from "lucide-react";
import { Button } from "@m-ai-a/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@m-ai-a/ui/components/dropdown-menu";
import { LANGUAGES, isLang, useI18n } from "@m-ai-a/ui/i18n";
import type { ThemeChoice } from "@m-ai-a/ui/lib/theme";
import { useThemeChoice } from "../prefs";

export function PrefsItems() {
  const { t, lang, setLang } = useI18n();
  const [theme, setTheme] = useThemeChoice();
  return (
    <>
      <DropdownMenuLabel>{t("Language")}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={lang} onValueChange={(v) => isLang(v) && setLang(v)}>
        {Object.entries(LANGUAGES).map(([code, name]) => (
          <DropdownMenuRadioItem key={code} value={code} lang={code}>
            {name}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{t("Theme")}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as ThemeChoice)}>
        <DropdownMenuRadioItem value="system">{t("System")}</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="light">{t("Light")}</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="dark">{t("Dark")}</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </>
  );
}

/** `field`: drawn like a field with a globe and an arrow (the sign-in pages' foot, as the designer drew the language). */
export function PrefsMenu({ look = "ghost" }: { look?: "ghost" | "field" }) {
  const { t, lang } = useI18n();
  const field = look === "field";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={field ? "field" : "ghost"} size={field ? "default" : "sm"}>
          {field ? <Globe aria-hidden="true" /> : <Languages aria-hidden="true" />}
          {/* The visible text starts the name (WCAG 2.5.3), so speech control can say what it sees. */}
          {LANGUAGES[lang]}
          <span className="sr-only">, {t("Language and theme")}</span>
          {field ? <ChevronDown aria-hidden="true" /> : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <PrefsItems />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
