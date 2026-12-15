/**
 * CSV files for spreadsheet apps (usage, verified answers): UTF-8 with a byte order mark (so Excel reads it as UTF-8),
 * CRLF line ends, and text cells quoted and kept as text.
 */

/** A text that starts like a formula in a spreadsheet: = + - @, a tab or a carriage return. */
export const CSV_FORMULA = /^[=+\-@\t\r]/;

/** A text cell: quoted, and with a leading apostrophe when it starts like a formula, so a spreadsheet shows it as text. */
export const csvCell = (value: string): string => `"${(CSV_FORMULA.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;

/** The separator a CSV query names: `semicolon` for spreadsheets that expect `;` (a decimal comma), else `,`. */
export const csvSeparator = (separator: "comma" | "semicolon"): string => (separator === "semicolon" ? ";" : ",");

/** A whole file of text cells, the first row included. */
export const csvFile = (rows: string[][], separator: "comma" | "semicolon"): string =>
  `﻿${rows.map((r) => r.map(csvCell).join(csvSeparator(separator))).join("\r\n")}\r\n`;
