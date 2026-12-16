/**
 * Files for spreadsheets (the usage and the conversations exports): UTF-8 with a byte order mark, one header row,
 * CRLF line ends. Text cells are quoted, and a text that starts like a formula (= + - @, a tab or a carriage return)
 * gets a leading apostrophe, so a spreadsheet shows it as text and never runs it. `semicolon` separates with ";", for
 * spreadsheets in Italian and many other languages; their numbers then take a decimal comma.
 */
export type CsvSeparator = "comma" | "semicolon";

export const CSV_BOM = "\uFEFF";
export const CSV_EOL = "\r\n";

/** A text cell; null is an empty cell. */
export function csvText(v: string | null | undefined): string {
  if (v === null || v === undefined) return "";
  return `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
}

/** A number cell; null is an empty cell. */
export function csvNumber(v: number | null, separator: CsvSeparator): string {
  if (v === null) return "";
  return separator === "semicolon" ? String(v).replace(".", ",") : String(v);
}

/** The cells of one row, joined. */
export function csvRow(cells: readonly string[], separator: CsvSeparator): string {
  return cells.join(separator === "semicolon" ? ";" : ",");
}
