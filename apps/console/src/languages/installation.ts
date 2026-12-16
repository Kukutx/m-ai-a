/**
 * What new widgets and assistants start with on this installation (GET /v1/admin/defaults): its language, the
 * languages the chat has an interface for (each by its own name), a new assistant's texts, and the messages that
 * translate themselves. The languages come from the server's language files, so a new language is added there only
 * (as the classic console, lib/languages.js).
 */
import { useQuery } from "@tanstack/react-query";
import type { AdminDefaults } from "@m-ai-a/protocol";
import { api } from "../session/api";
import { useQueryKey } from "../session/session";

/** The installation's defaults, read once per person (they change only with a new release). */
export function useInstallation() {
  const key = useQueryKey();
  return useQuery({ queryKey: key("defaults"), queryFn: ({ signal }) => api<AdminDefaults>("/v1/admin/defaults", { signal }), staleTime: Infinity });
}

/**
 * A language's own name ("Italiano"): the server's for a language the chat has an interface in, the browser's for
 * another (with a capital), else its code.
 */
export function languageName(code: string, installation: AdminDefaults | null | undefined): string {
  const own = installation?.languages.find((l) => l.code === code)?.name;
  if (own) return own;
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code);
    if (name && name !== code) return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {}
  return code;
}

/** Whether the chat has an interface in this language. */
export const hasInterface = (code: string, installation: AdminDefaults | null | undefined): boolean => Boolean(installation?.languages.some((l) => l.code === code));
