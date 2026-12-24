/**
 * The sign-in page's texts by language. In a file without zod, with an address of its own (`@m-ai-a/protocol/sign-in-texts`):
 * the console's sign-in is the first thing a browser downloads, and the package's index brings every schema with it.
 */
import type { SignInPage } from "./admin.js";

/** The sign-in page's texts that are written per language (1.0.52); the names (`logoName`, `poweredByName`) are not. */
export const SIGN_IN_PAGE_TEXTS = ["title", "text", "serviceText"] as const;

/**
 * The sign-in page's texts for a person whose console is in `lang`: those written in that language (the main ones when
 * they are in it, else its version), each one missing null (the console then shows its own text in `lang`, or nothing).
 * `installation`: the installation's language, the main texts' when the page names none. Never a text in another language.
 */
export function signInPageTexts(
  page: Partial<SignInPage> | null | undefined,
  installation: string | null | undefined,
  lang: string,
): Record<(typeof SIGN_IN_PAGE_TEXTS)[number], string | null> {
  const main = page?.language ?? installation ?? null;
  const own: Partial<Record<(typeof SIGN_IN_PAGE_TEXTS)[number], string | null>> = main === lang ? (page ?? {}) : (page?.texts?.[lang] ?? {});
  return { title: own.title ?? null, text: own.text ?? null, serviceText: own.serviceText ?? null };
}
