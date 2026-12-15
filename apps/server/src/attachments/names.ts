/**
 * The name a visitor's file is stored, listed and downloaded under (1.0.50). The visitor chooses it, so it says nothing
 * about the content: it loses paths, control characters and the characters that reverse the order of text (with them
 * "Fattura_<U+202E>fdp.exe" shows as "Fattura_exe.pdf" but is saved as an .exe), and it takes the extension of the
 * type the server checked and stored, so the copy a person saves opens as that type.
 */

/** The extensions each stored type may keep; the first is the one given to a name without one of them. */
const EXTENSIONS: Readonly<Record<string, readonly string[]>> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg", "jpe", "jfif"],
  "image/gif": ["gif"],
  "image/webp": ["webp"],
  "application/pdf": ["pdf"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "text/markdown": ["md", "markdown"],
  "text/csv": ["csv"],
  // Text formats a system opens in an editor or a viewer; a script (.bat, .js, .ps1, .html...) becomes .txt.
  "text/plain": ["txt", "text", "log", "tsv", "json", "yaml", "yml", "rst", "adoc"],
};

/** Control characters, and the marks and overrides of text direction (U+061C, U+200E/F, U+202A-202E, U+2066-2069). */
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u001f\u007f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** A display name without paths, control characters or direction marks. */
export function cleanName(name: string | null | undefined): string | null {
  const n = (name ?? "").replace(/[\\/]+/g, "_").replace(HIDDEN, "").trim().slice(0, 200);
  return n || null;
}

/** The clean name with the extension of `mediaType`: a wrong one is replaced ("x.exe" as a PDF: "x.pdf"), a missing one added. */
export function storedName(name: string | null | undefined, mediaType: string): string | null {
  // Windows drops dots and spaces at the end of a name, so "x.pdf.exe." would be saved as "x.pdf.exe".
  const n = cleanName(name)?.replace(/[.\s]+$/, "");
  if (!n) return null;
  const allowed = EXTENSIONS[mediaType];
  if (!allowed) return n;
  const ext = /\.([^.]*)$/.exec(n);
  if (ext && allowed.includes(ext[1]!.toLowerCase())) return n;
  // What follows the last dot reads as an extension (letters, maybe digits): replaced; else ("v2.1", "a. b") kept.
  const base = ext && /^[a-z0-9]{1,10}$/i.test(ext[1]!) && /[a-z]/i.test(ext[1]!) ? n.slice(0, ext.index) : n;
  return `${base || "file"}.${allowed[0]}`;
}
