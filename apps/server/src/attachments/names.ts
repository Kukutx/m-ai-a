/**
 * The names a visitor's file has (1.0.50). The visitor chooses it, so it says nothing about the content.
 *
 * - The name people read (`storedName`): the visitor's own, without paths, control characters and the characters that
 *   reverse the order of text (with them "Fattura_<U+202E>fdp.exe" shows as "Fattura_exe.pdf" but is saved as an .exe),
 *   with the extension of the type the server checked and stored. The server sends it with every message and upload,
 *   so clients show it as it comes.
 * - The name a copy is saved under (`fileName`): the same, without what Windows or a mail program refuses. A colon
 *   names an NTFS alternate stream ("con.pdf:evil.pdf" writes the file out of sight, inside an empty "con.pdf"), and
 *   "con", "nul" or "com1" are devices.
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

/**
 * Control characters (C0, DEL, C1), the line and paragraph separators, and the marks and overrides of text direction
 * (U+061C, U+200E/F, U+202A-202E, U+2066-2069).
 */
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** Characters a name read may hold, at most; counted in characters, so none is cut in half. */
const NAME_CHARS = 200;

/** A display name without paths, control characters or direction marks. */
export function cleanName(name: string | null | undefined): string | null {
  const n = Array.from((name ?? "").replace(/[\\/]+/g, "_").replace(HIDDEN, "").trim())
    .slice(0, NAME_CHARS)
    .join("");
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

/** What Windows refuses in a name (paths and control characters are gone already); mail programs save under it. */
const REFUSED = /[<>:"|?*]/g;
/** Windows devices, also before an extension, and with the superscript digits Windows reads as digits. */
const DEVICE = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]|conin\$|conout\$)$/i;
/** Bytes of a saved name, at most: disks take 255, and the folder it lands in counts towards Windows' 260 for a path. */
const FILE_BYTES = 200;

/** The name a copy of the file is saved under: the name read, without what a disk or a mail program refuses. */
export function fileName(name: string | null | undefined, mediaType: string): string {
  const shown = storedName(name, mediaType) ?? storedName("file", mediaType) ?? "file";
  // The extension the type gave it stays whole; the rest is made safe, and cut to fit.
  const ext = /\.[^.]*$/.exec(shown);
  const typed = ext !== null && EXTENSIONS[mediaType]?.includes(ext[0].slice(1).toLowerCase()) === true;
  const suffix = typed ? ext[0] : "";
  // A name that starts with a dot is hidden on Linux and macOS.
  let base = (typed ? shown.slice(0, ext.index) : shown).replace(REFUSED, "_").replace(/^[.\s]+/, "");
  if (DEVICE.test(base.split(".")[0]!.trimEnd())) base = `_${base}`;
  const chars = Array.from(base);
  while (chars.length && Buffer.byteLength(chars.join("") + suffix) > FILE_BYTES) chars.pop();
  // Windows drops dots and spaces at the end of a name.
  const kept = suffix ? chars.join("") : chars.join("").replace(/[.\s]+$/, "");
  return (kept || "file") + suffix;
}
