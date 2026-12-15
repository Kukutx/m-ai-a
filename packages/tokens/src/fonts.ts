/**
 * The brand's fonts, shipped in this package (fonts/, declared in fonts/fonts.css, licence fonts/OFL.txt) and never
 * downloaded from another host (design §4.5 rule 7). Poppins sets text; Outfit sets titles and numbers. Each stack
 * ends in the platform's own font, which also draws any character outside the Latin subsets.
 */
import { SYSTEM_FONT } from "./roles.ts";

/** The files in fonts/: family, weight (a range for a variable font) and file name. */
export const BRAND_FONT_FILES = [
  { family: "Poppins", weight: "400", file: "poppins-400.woff2" },
  { family: "Poppins", weight: "500", file: "poppins-500.woff2" },
  { family: "Poppins", weight: "600", file: "poppins-600.woff2" },
  { family: "Poppins", weight: "700", file: "poppins-700.woff2" },
  { family: "Outfit", weight: "100 900", file: "outfit-variable.woff2" },
] as const;

/** Text: labels, paragraphs, fields, tables. */
export const TEXT_FONT = `"Poppins",${SYSTEM_FONT}`;

/** Titles and figures: page titles, card titles, the numbers of counters and charts. */
export const HEADING_FONT = `"Outfit",${TEXT_FONT}`;
