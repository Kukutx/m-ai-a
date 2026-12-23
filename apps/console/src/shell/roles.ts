/** The names of an organisation's roles, in English, translated where shown. */
import type { Role } from "@m-ai-a/protocol";
import { msg } from "@m-ai-a/ui/i18n";

export const ROLE_NAMES: Record<Role, string> = {
  owner: msg("Owner"),
  admin: msg("Admin"),
  editor: msg("Editor"),
  analyst: msg("Analyst"),
  agent: msg("Agent"),
  viewer: msg("Viewer"),
};
