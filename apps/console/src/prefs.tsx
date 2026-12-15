/** The person's display choices: light or dark (language lives in the i18n provider). */
import * as React from "react";
import { useTheme, type ThemeChoice } from "@m-ai-a/ui/lib/theme";

const ThemeContext = React.createContext<[ThemeChoice, (c: ThemeChoice) => void] | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const value = useTheme();
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useThemeChoice(): [ThemeChoice, (c: ThemeChoice) => void] {
  const v = React.useContext(ThemeContext);
  if (!v) throw new Error("useThemeChoice outside ThemeProvider");
  return v;
}
