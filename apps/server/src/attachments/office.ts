/**
 * What a visitor's Word file (.docx) may carry besides its text, pictures and charts. A person on the team opens it in
 * Word, so nothing in it may run or fetch code. Refused, by kind:
 *
 * - `macros`: a VBA project (vbaProject.bin, vbaData.xml, the toolbars of macros), a main part that says it has them (a
 *   .docm saved as .docx), a macro-enabled Office file inside;
 * - `activex`: ActiveX controls;
 * - `embedded_object`: OLE objects (they wrap any file, which opens with a double click), files of the older Office
 *   formats (they may hold macros of their own), anything else under `embeddings/` that is not an Office Open XML
 *   document. A document inside (a chart's workbook) is checked the same way, to a depth of three;
 * - `program`: a program or a script, by its name (.exe, .js, .hta, .lnk...) or by its first bytes (Windows, Linux, macOS);
 * - `remote_content`: a template, an object, a frame or a sub-document that Word loads from another machine when the
 *   file opens (template injection, CVE-2017-0199, CVE-2022-30190). A template on the author's own disk is no such thing.
 *
 * The archive is walked strictly: one central directory that lists every entry, local headers that agree with it, nothing
 * hidden between entries, no part twice. A lenient reader (Word's repair) could find in a file that breaks these rules
 * what was never checked, so such a file is refused as damaged. Every part is judged by its name, its first bytes and
 * the relationships that point to it, whatever its name says.
 *
 * Not looked for: fields that start other programs (DDE), which Word keeps off by default since 2017, and links a
 * person clicks.
 */
import { createInflateRaw, inflateRaw, type InflateOptions } from "node:zlib";

export type ActiveContent = "macros" | "activex" | "embedded_object" | "program" | "remote_content";

/** The kinds in the order they are named. */
const KINDS: readonly ActiveContent[] = ["macros", "activex", "embedded_object", "program", "remote_content"];

/** Why a Word file is not taken; null when it is. */
export type WordFileProblem = { problem: "not_word" } | { problem: "damaged" } | { problem: "active"; found: ActiveContent[] };

export interface ZipEntry {
  name: string;
  method: 0 | 8;
  compressedSize: number;
  size: number;
  /** Where its data starts in the archive. */
  start: number;
}

/** Parts in one archive, at most: Word writes tens, a document full of pictures some hundreds. */
const MAX_ENTRIES = 4096;
/** Documents inside documents: a chart's workbook is one level. */
const MAX_DEPTH = 3;
/** A relationships or content-types part, unpacked. */
const XML_BYTES = 8 * 1024 * 1024;
/** A document inside, unpacked. */
const INNER_BYTES = 32 * 1024 * 1024;
/** Everything unpacked to check one file, as much as reading it may unpack. */
const TOTAL_BYTES = 64 * 1024 * 1024;
/** The first bytes of a part, which say what it is. */
const HEAD_BYTES = 4096;

const LOCAL = 0x04034b50;
const LOCAL_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/** A part's name as OPC compares them: no case, forward slashes, no leading slash. */
const partKey = (name: string) => name.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();

/** The entries of a ZIP archive, walked strictly (see above); null when it cannot be walked so. */
export function zipEntries(b: Buffer): ZipEntry[] | null {
  if (b.length < 30 || b.readUInt32LE(0) !== LOCAL) return null;
  // The end record: the last 22 bytes, or before a comment of up to 64 KiB that reaches the end of the file exactly
  // (the same signature inside a comment is not the record).
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b.readUInt32LE(i) === 0x06054b50 && i + 22 + b.readUInt16LE(i + 20) === b.length) return directory(b, i);
  }
  return null;
}

function directory(b: Buffer, end: number): ZipEntry[] | null {
  // One disk, the counts agree, no ZIP64 marker: it sends readers to other offsets, and no Word file needs it.
  if (b.readUInt16LE(end + 4) !== 0 || b.readUInt16LE(end + 6) !== 0) return null;
  const count = b.readUInt16LE(end + 10);
  if (count !== b.readUInt16LE(end + 8) || count === 0 || count > MAX_ENTRIES) return null;
  const dirSize = b.readUInt32LE(end + 12);
  const dirAt = b.readUInt32LE(end + 16);
  if (dirAt + dirSize !== end) return null;
  const entries: ZipEntry[] = [];
  const spans: [number, number][] = [];
  const seen = new Set<string>();
  let at = dirAt;
  for (let k = 0; k < count; k++) {
    if (at + 46 > end || b.readUInt32LE(at) !== 0x02014b50) return null;
    const flags = b.readUInt16LE(at + 8);
    const method = b.readUInt16LE(at + 10);
    const compressedSize = b.readUInt32LE(at + 20);
    const size = b.readUInt32LE(at + 24);
    const nameLength = b.readUInt16LE(at + 28);
    const local = b.readUInt32LE(at + 42);
    const next = at + 46 + nameLength + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    // Encrypted, another compression, ZIP64, another disk: no Word file has them.
    if (flags & 1 || (method !== 0 && method !== 8) || next > end || b.readUInt16LE(at + 34) !== 0) return null;
    if (compressedSize === 0xffffffff || size === 0xffffffff || local === 0xffffffff || (method === 0 && compressedSize !== size)) return null;
    // The local header agrees with the directory: the same name and compression.
    const name = b.subarray(at + 46, at + 46 + nameLength);
    if (local + 30 > dirAt || b.readUInt32LE(local) !== LOCAL || b.readUInt16LE(local + 8) !== method) return null;
    const localName = b.readUInt16LE(local + 26);
    if (!b.subarray(local + 30, local + 30 + localName).equals(name)) return null;
    const start = local + 30 + localName + b.readUInt16LE(local + 28);
    if (start + compressedSize > dirAt) return null;
    // Two parts of one name (OPC ignores case): programs differ on which one they read.
    const text = name.toString("utf8");
    const key = partKey(text);
    if (seen.has(key)) return null;
    seen.add(key);
    entries.push({ name: text, method, compressedSize, size, start });
    spans.push([local, start + compressedSize]);
    at = next;
  }
  if (at !== end) return null;
  // Entries do not overlap, and nothing before, between or after them looks like one more to a reader that scans.
  spans.sort((x, y) => x[0] - y[0]);
  let from = 0;
  for (const [s, e] of [...spans, [dirAt, dirAt]] as [number, number][]) {
    if (s < from || b.subarray(from, s).includes(LOCAL_SIGNATURE)) return null;
    from = e;
  }
  return entries;
}

const PROGRAMS = new Set(
  (
    "exe com scr pif cpl dll ocx sys drv msi msp mst msix msixbundle appx appxbundle appinstaller application appref-ms gadget " +
    "bat cmd ps1 psm1 psd1 ps1xml psc1 vb vbs vbe js jse wsf wsh wsc ws hta sct jar lnk url scf reg inf msc chm hlp xll " +
    "library-ms searchconnector-ms settingcontent-ms diagcab xbap vsix sh bash csh ksh command app dmg pkg deb rpm apk py pyw"
  ).split(" "),
);
/** Office files that may carry macros. */
const MACRO_FILES = new Set("docm dotm xlsm xltm xlam xlsb pptm potm ppam ppsm sldm vsdm".split(" "));
/** Office Open XML documents: taken inside a document, and checked in turn. */
const OPEN_XML = new Set("docx dotx xlsx xltx pptx potx ppsx sldx vsdx".split(" "));
const isVba = (base: string) => /^vbaproject(signature\w*)?\.bin$/.test(base) || base === "vbadata.xml" || base === "attachedtoolbars.bin";

/** What the parts' names say. */
function byName(entries: readonly ZipEntry[], found: Set<ActiveContent>): void {
  for (const e of entries) {
    const path = partKey(e.name).split("/");
    const base = path.pop()!;
    const ext = /\.([^.]+)$/.exec(base)?.[1] ?? "";
    if (isVba(base) || MACRO_FILES.has(ext)) found.add("macros");
    if (path.includes("activex")) found.add("activex");
    if (PROGRAMS.has(ext)) found.add("program");
    if (path.includes("embeddings") && !OPEN_XML.has(ext) && !MACRO_FILES.has(ext)) found.add("embedded_object");
  }
}

/** The kinds the parts' names alone show (what can be judged without unpacking anything). */
export function activeByName(entries: readonly ZipEntry[]): ActiveContent[] {
  const found = new Set<ActiveContent>();
  byName(entries, found);
  return KINDS.filter((k) => found.has(k));
}

/** A program for Windows (MZ with its PE header), Linux (ELF), macOS (Mach-O) or Java. */
function isProgram(h: Buffer): boolean {
  if (h.length >= 2 && h[0] === 0x4d && h[1] === 0x5a) {
    if (h.length < 0x40) return true;
    const pe = h.readUInt32LE(0x3c);
    // A header past the bytes read: taken for a program, as the bytes read cannot say otherwise.
    return pe + 4 > h.length || h.readUInt32LE(pe) === 0x00004550;
  }
  if (h.length < 4) return false;
  return [0x7f454c46, 0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(h.readUInt32BE(0));
}

/** What a part's first bytes say it is: a program, an OLE compound file, a ZIP archive (a document inside). */
function sniff(h: Buffer): "program" | "ole" | "zip" | null {
  if (h.length >= 8 && h.readUInt32BE(0) === 0xd0cf11e0 && h.readUInt32BE(4) === 0xa1b11ae1) return "ole";
  if (h.length >= 4 && h.readUInt32LE(0) === LOCAL) return "zip";
  return isProgram(h) ? "program" : null;
}

/** The first `n` bytes of an entry, unpacking no more than that. */
function head(b: Buffer, e: ZipEntry, n: number): Promise<Buffer> {
  const data = b.subarray(e.start, e.start + e.compressedSize);
  if (e.method === 0) return Promise.resolve(data.subarray(0, n));
  return new Promise((resolve) => {
    const z = createInflateRaw();
    const got: Buffer[] = [];
    let length = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      z.removeAllListeners("data");
      z.destroy();
      resolve(Buffer.concat(got).subarray(0, n));
    };
    z.on("data", (c: Buffer) => {
      got.push(c);
      length += c.length;
      if (length >= n) finish();
    });
    z.on("end", finish);
    // A cut or damaged stream: what was unpacked before it says what the part starts with.
    z.on("error", finish);
    z.end(data.subarray(0, 64 * 1024));
  });
}

const inflateRawAsync = (data: Buffer, o: InflateOptions) =>
  new Promise<Buffer>((resolve, reject) => inflateRaw(data, o, (err, out) => (err ? reject(err) : resolve(out))));

interface Budget {
  left: number;
}

/** A whole entry, unpacked off the event loop within `cap` and what is left of the budget; null when it cannot be. */
async function whole(b: Buffer, e: ZipEntry, cap: number, budget: Budget): Promise<Buffer | null> {
  const data = b.subarray(e.start, e.start + e.compressedSize);
  const limit = Math.min(cap, budget.left);
  if (limit < 1) return null;
  let out: Buffer;
  if (e.method === 0) {
    if (data.length > limit) return null;
    out = data;
  } else {
    try {
      out = await inflateRawAsync(data, { maxOutputLength: limit });
    } catch {
      return null;
    }
  }
  budget.left -= out.length;
  return out;
}

/** An XML part's text, in the encodings OPC allows: UTF-8, UTF-16 either way (with or without its mark). */
function xmlText(b: Buffer): string {
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.subarray(3).toString("utf8");
  const big = (x: Buffer) => Buffer.from(x.subarray(0, x.length - (x.length % 2))).swap16().toString("utf16le");
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString("utf16le");
  if (b[0] === 0xfe && b[1] === 0xff) return big(b.subarray(2));
  if (b.length > 1 && b[0] !== 0 && b[1] === 0) return b.toString("utf16le");
  if (b.length > 1 && b[0] === 0 && b[1] !== 0) return big(b);
  return b.toString("utf8");
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()]!;
    const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n <= 0x10ffff ? String.fromCodePoint(n) : "\ufffd";
  });

/** Whether Word would fetch a relationship's external target from another machine. */
export function remoteTarget(target: string): boolean {
  const t = unescapeXml(target).trim().replace(/\\/g, "/");
  // \\server\share, //server/share
  if (t.startsWith("//")) return true;
  // A drive (C:\...), or a path beside the file.
  if (/^[a-z]:/i.test(t)) return false;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(t)?.[1]?.toLowerCase();
  if (!scheme) return false;
  if (scheme !== "file") return true;
  try {
    const u = new URL(t);
    if (u.hostname && u.hostname.toLowerCase() !== "localhost") return true;
    // file:////server/share and file:///%5C%5Cserver%5Cshare are shares too.
    return decodeURIComponent(u.pathname).replace(/\\/g, "/").startsWith("//");
  } catch {
    return true;
  }
}

/** Relationship types (their last segment) whose part runs code, by kind. */
const ACTIVE_TYPES: Readonly<Record<string, ActiveContent>> = {
  vbaproject: "macros",
  wordvbadata: "macros",
  vbaprojectsignature: "macros",
  vbaprojectsignatureagile: "macros",
  vbaprojectsignaturev3: "macros",
  attachedtoolbars: "macros",
  control: "activex",
  activexcontrolbinary: "activex",
  oleobject: "embedded_object",
};
/** Relationship types whose external target Word loads as the file opens (a link a person clicks is not one). */
const LOADED_TYPES = new Set(["attachedtemplate", "oleobject", "frame", "subdocument", "package", "afchunk", "control", "activexcontrolbinary"]);

const RELATIONSHIP_TAG = /<(?:[\w.-]+:)?Relationship(?=[\s/>])/g;
const RELATIONSHIP = /<(?:[\w.-]+:)?Relationship((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/g;
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** What a relationships part points to; false when it holds what cannot be read the way Word reads it. */
function relationships(xml: string, found: Set<ActiveContent>): boolean {
  const all = xml.match(RELATIONSHIP_TAG)?.length ?? 0;
  let read = 0;
  for (const m of xml.matchAll(RELATIONSHIP)) {
    read++;
    const a: Record<string, string> = {};
    for (const x of m[1]!.matchAll(ATTRIBUTE)) a[x[1]!.toLowerCase()] = unescapeXml(x[2] ?? x[3] ?? "");
    const type = (a.type ?? "").trim().split("/").at(-1)!.toLowerCase();
    if ((a.targetmode ?? "").trim().toLowerCase() === "external") {
      // An object linked from anywhere runs what it links to; the others only when they come from another machine.
      if (type === "oleobject" || (LOADED_TYPES.has(type) && remoteTarget(a.target ?? ""))) found.add("remote_content");
    } else if (ACTIVE_TYPES[type]) {
      found.add(ACTIVE_TYPES[type]);
    }
  }
  return read === all;
}

/** Walk an archive's parts; false when one of them cannot be checked. */
async function walk(b: Buffer, entries: readonly ZipEntry[], depth: number, found: Set<ActiveContent>, budget: Budget, signal?: AbortSignal): Promise<boolean> {
  byName(entries, found);
  for (const e of entries) {
    if (signal?.aborted) return false;
    const key = partKey(e.name);
    let first: Buffer;
    if (key.endsWith(".rels") || key === "[content_types].xml") {
      const raw = await whole(b, e, XML_BYTES, budget);
      if (!raw) return false;
      const xml = xmlText(raw);
      // No document type declarations: they define entities that would hide what a relationship says.
      if (/<!(DOCTYPE|ENTITY)/i.test(xml)) return false;
      if (key.endsWith(".rels")) {
        if (!relationships(xml, found)) return false;
      } else if (/macroEnabled|vnd\.ms-office\.vbaProject|vnd\.ms-word\.vbaData/i.test(xml)) {
        found.add("macros");
      }
      first = raw.subarray(0, HEAD_BYTES);
    } else if (key.endsWith(".odttf")) {
      // Fonts, whose first bytes Word scrambles: they say nothing.
      continue;
    } else {
      first = await head(b, e, HEAD_BYTES);
    }
    const kind = sniff(first);
    const base = key.split("/").at(-1)!;
    if (kind === "program") found.add("program");
    // An OLE file is an object, unless it is the VBA project or an ActiveX control, already named for what it is.
    else if (kind === "ole" && !isVba(base) && !key.split("/").includes("activex")) found.add("embedded_object");
    else if (kind === "zip") {
      // A document inside: checked in turn, within the depth and the budget, or refused as an object not checked.
      const inner = depth + 1 < MAX_DEPTH ? await whole(b, e, INNER_BYTES, budget) : null;
      const parts = inner ? zipEntries(inner) : null;
      if (!inner || !parts || !(await walk(inner, parts, depth + 1, found, budget, signal))) found.add("embedded_object");
    }
  }
  return true;
}

/** Whether a visitor's Word file is taken: null, or why not. */
export async function checkWordFile(b: Buffer, signal?: AbortSignal): Promise<WordFileProblem | null> {
  const entries = zipEntries(b);
  if (!entries) return b.length >= 4 && b.readUInt32LE(0) === LOCAL ? { problem: "damaged" } : { problem: "not_word" };
  if (!entries.some((e) => e.name === "word/document.xml")) return { problem: "not_word" };
  const found = new Set<ActiveContent>();
  if (!(await walk(b, entries, 0, found, { left: TOTAL_BYTES }, signal))) return { problem: "damaged" };
  return found.size ? { problem: "active", found: KINDS.filter((k) => found.has(k)) } : null;
}

const WORDS: Readonly<Record<ActiveContent, string>> = {
  macros: "macros",
  activex: "ActiveX controls",
  embedded_object: "embedded objects",
  program: "programs",
  remote_content: "content loaded from another site",
};

/** The refusal in words, for the API's message (clients show their own text from `details.found`). */
export function activeContentMessage(found: readonly ActiveContent[]): string {
  const words = found.map((k) => WORDS[k]);
  const list = words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? "active content");
  return `Word files with ${list} are not accepted: save the document as PDF, or without them, and send it again`;
}
