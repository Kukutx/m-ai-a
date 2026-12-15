/**
 * An organisation's colour on top of the console's tokens. Everything else stays the theme's; the organisation's
 * name and logo come with its brand from the server (`me.brand`, `/auth/brand`). The colour is darkened or lightened
 * until it is readable as text, as a button and as a button under the pointer on that scheme's surfaces (accent.ts).
 */
import { consoleAccent } from "./accent.ts";
import { toHex } from "./color.ts";
import { consoleDark, consoleLight } from "./console.ts";

/** The variables an organisation's primary colour sets in one scheme; none for a value that is not a colour. */
export function brandVars(primary: string | null | undefined, scheme: "light" | "dark"): Record<string, string> {
  const hex = toHex(primary);
  if (!hex) return {};
  const t = scheme === "dark" ? consoleDark : consoleLight;
  const { primary: p, foreground: fg } = consoleAccent(hex, [t.background, t.card]);
  return {
    "--primary": p,
    "--primary-foreground": fg,
    "--ring": p,
    "--sidebar-primary": p,
    "--sidebar-primary-foreground": fg,
    "--sidebar-ring": p,
  };
}

/** Every variable brandVars may set, to clear them. */
export const BRAND_VARS = ["--primary", "--primary-foreground", "--ring", "--sidebar-primary", "--sidebar-primary-foreground", "--sidebar-ring"] as const;
