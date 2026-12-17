/**
 * The console's catalogues: one file per page group and language, so builders of different pages never edit the
 * same file (design §5). The kit's own few texts come from packages/ui. English is the key and needs no file. test/catalog.test.ts checks them against the code.
 */
import type { Catalog, Lang } from "@m-ai-a/ui/i18n";
import kitIt from "@m-ai-a/ui/texts/it.json";
import itCommon from "./it/common.json";
import itConversations from "./it/conversations.json";
import itGallery from "./it/gallery.json";
import itInsights from "./it/insights.json";
import itKnowledge from "./it/knowledge.json";
import itLanguages from "./it/languages.json";
import itOverview from "./it/overview.json";
import itPlatform from "./it/platform.json";
import itReadiness from "./it/readiness.json";
import itShell from "./it/shell.json";
import itSettings from "./it/settings.json";
import itShared from "./it/shared.json";
import itSignin from "./it/signin.json";
import itUsage from "./it/usage.json";
import itWidgets from "./it/widgets.json";

export const FILES: Record<string, Catalog> = {
  "ui/it.json": kitIt,
  "it/common.json": itCommon,
  "it/conversations.json": itConversations,
  "it/gallery.json": itGallery,
  "it/insights.json": itInsights,
  "it/knowledge.json": itKnowledge,
  "it/languages.json": itLanguages,
  "it/overview.json": itOverview,
  "it/platform.json": itPlatform,
  "it/readiness.json": itReadiness,
  "it/shell.json": itShell,
  "it/settings.json": itSettings,
  "it/shared.json": itShared,
  "it/signin.json": itSignin,
  "it/usage.json": itUsage,
  "it/widgets.json": itWidgets,
};

export const CATALOGS: Partial<Record<Lang, Catalog>> = {
  it: { ...kitIt, ...itCommon, ...itShell, ...itSettings, ...itShared, ...itReadiness, ...itLanguages, ...itSignin, ...itUsage, ...itWidgets, ...itKnowledge, ...itGallery, ...itOverview, ...itConversations, ...itInsights, ...itPlatform },
};
