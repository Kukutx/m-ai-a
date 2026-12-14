/**
 * The console's catalogues: one file per page group and language, so builders of different pages never edit the
 * same file (design §5). English is the key and needs no file. test/catalog.test.ts checks them against the code.
 */
import type { Catalog, Lang } from "@m-ai-a/ui/i18n";
import itCommon from "./it/common.json";
import itShell from "./it/shell.json";
import itSignin from "./it/signin.json";
import itWidgets from "./it/widgets.json";

export const FILES: Record<string, Catalog> = {
  "it/common.json": itCommon,
  "it/shell.json": itShell,
  "it/signin.json": itSignin,
  "it/widgets.json": itWidgets,
};

export const CATALOGS: Partial<Record<Lang, Catalog>> = {
  it: { ...itCommon, ...itShell, ...itSignin, ...itWidgets },
};
