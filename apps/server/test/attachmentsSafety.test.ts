/**
 * What a visitor's file is called on a disk and in a mail, and what a Word file may carry: a name that Windows or a mail
 * program refuses (a colon opens an NTFS alternate stream: "con.pdf:evil.exe") is saved under a safe one while the
 * name people read stays the visitor's; a Word file that carries macros, ActiveX controls, embedded objects, programs
 * or content it loads from elsewhere when it opens is refused before it is stored, with the reason in the answer.
 *
 * The Word files are built here as Word writes them: content types, relationships, a picture, a link, a chart with its
 * workbook; each refused one adds what an attacker adds.
 */
import { readFileSync } from "node:fs";
import { deflateRawSync, inflateRawSync as inflate } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { attachmentResponse, readFileText } from "../src/attachments/attachments.js";
import { cleanName, fileName, storedName } from "../src/attachments/names.js";
import { checkWordFile } from "../src/attachments/office.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { ApiError } from "../src/lib/errors.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// ------------------------------------------------------------------ sample files

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Buffer) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

type Part = [name: string, content: string | Uint8Array];
interface ZipOptions {
  /** Entries stored without compression (as some tools write them). */
  store?: boolean;
  /** Entries written in the file but left out of the central directory, where only a reader scanning signatures finds them. */
  hide?: string[];
  /** Another name in an entry's local header than in the directory: name in the directory → name in the header. */
  localName?: Record<string, string>;
}

/** A ZIP archive as Word writes it: deflated entries with their CRC, UTF-8 names, one central directory. */
function zipFile(parts: Part[], o: ZipOptions = {}): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, content] of parts) {
    const raw = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
    const method = o.store ? 0 : 8;
    const data = method ? deflateRawSync(raw) : raw;
    const n = Buffer.from(name, "utf8");
    const ln = Buffer.from(o.localName?.[name] ?? name, "utf8");
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(method, 8);
    head.writeUInt32LE(crc32(raw), 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(ln.length, 26);
    local.push(head, ln, data);
    if (!o.hide?.includes(name)) {
      const dir = Buffer.alloc(46);
      dir.writeUInt32LE(0x02014b50, 0);
      dir.writeUInt16LE(20, 4);
      dir.writeUInt16LE(20, 6);
      dir.writeUInt16LE(0x0800, 8);
      dir.writeUInt16LE(method, 10);
      dir.writeUInt32LE(crc32(raw), 16);
      dir.writeUInt32LE(data.length, 20);
      dir.writeUInt32LE(raw.length, 24);
      dir.writeUInt16LE(n.length, 28);
      dir.writeUInt32LE(at, 42);
      central.push(dir, n);
    }
    at += 30 + ln.length + data.length;
  }
  const cd = Buffer.concat(central);
  const count = central.length / 2;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...local, cd, end]);
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const MSR = "http://schemas.microsoft.com/office/2006/relationships/";
const rel = (id: string, type: string, target: string, external = false) =>
  `<Relationship Id="${id}" Type="${type}" Target="${target}"${external ? ' TargetMode="External"' : ""}/>`;
const rels = (...r: string[]) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${r.join("")}</Relationships>`;
const types = (main: string, ...more: string[]) =>
  `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
  '<Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>' +
  '<Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/>' +
  `<Override PartName="/word/document.xml" ContentType="${main}"/>${more.join("")}</Types>`;
const WORD_MAIN = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const TEXT = "Domanda di accesso agli atti";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
/** An OLE compound file (what an embedded object, a VBA project or an ActiveX control is stored as). */
const CFB = Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.alloc(504, 0x11)]);
/** A Windows program: "MZ", the offset of its header, "PE\0\0". */
const EXE = (() => {
  const b = Buffer.alloc(512, 0x90);
  b.write("MZ", 0, "latin1");
  b.writeUInt32LE(0x80, 0x3c);
  b.write("PE\0\0", 0x80, "latin1");
  return b;
})();

/** A workbook as a chart in Word keeps its data. */
const workbook = (more: Part[] = []) =>
  zipFile([
    ["[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`],
    ["_rels/.rels", rels(rel("rId1", `${R}officeDocument`, "xl/workbook.xml"))],
    ["xl/workbook.xml", `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Foglio1" sheetId="1"/></sheets></workbook>`],
    ["xl/worksheets/sheet1.xml", `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>`],
    ...more,
  ]);

interface DocxOptions {
  /** More parts, or parts replaced. */
  parts?: Part[];
  /** More relationships of the document. */
  docRels?: string[];
  /** Relationships of the settings (where a template is attached). */
  settingsRels?: string[];
  /** The main part's content type. */
  main?: string;
  zip?: ZipOptions;
}

/** A Word file with a picture, a link to a site, a chart and its workbook, and the parts each case adds. */
function docx(o: DocxOptions = {}): Uint8Array {
  const base: Part[] = [
    ["[Content_Types].xml", types(o.main ?? WORD_MAIN)],
    ["_rels/.rels", rels(rel("rId1", `${R}officeDocument`, "word/document.xml"))],
    [
      "word/document.xml",
      `${XML}<w:document ${W}><w:body><w:p><w:r><w:t>${TEXT}</w:t></w:r></w:p>` +
        '<w:p><w:hyperlink r:id="rId4"><w:r><w:t>Modulistica</w:t></w:r></w:hyperlink></w:p></w:body></w:document>',
    ],
    [
      "word/_rels/document.xml.rels",
      rels(
        rel("rId1", `${R}styles`, "styles.xml"),
        rel("rId2", `${R}settings`, "settings.xml"),
        rel("rId3", `${R}image`, "media/image1.png"),
        rel("rId4", `${R}hyperlink`, "https://www.example.org/modulistica", true),
        rel("rId5", `${R}chart`, "charts/chart1.xml"),
        ...(o.docRels ?? []),
      ),
    ],
    ["word/styles.xml", `${XML}<w:styles ${W}/>`],
    ["word/settings.xml", `${XML}<w:settings ${W}/>`],
    ["word/media/image1.png", PNG],
    ["word/charts/chart1.xml", `${XML}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/>`],
    ["word/charts/_rels/chart1.xml.rels", rels(rel("rId1", `${R}package`, "../embeddings/Microsoft_Excel_Worksheet.xlsx"))],
    ["word/embeddings/Microsoft_Excel_Worksheet.xlsx", workbook()],
  ];
  if (o.settingsRels) base.push(["word/_rels/settings.xml.rels", rels(...o.settingsRels)]);
  const replaced = new Map(o.parts ?? []);
  const parts = base.map(([n, c]): Part => [n, replaced.get(n) ?? c]);
  for (const p of o.parts ?? []) if (!base.some(([n]) => n === p[0])) parts.push(p);
  return Uint8Array.from(zipFile(parts, o.zip));
}

/** How readFileText answered: the text read, or the refusal's code and details. */
async function read(data: Uint8Array, textOptional = false) {
  try {
    const r = await readFileText(data, { name: "domanda.docx", contentType: DOCX, textOptional });
    return { ok: true as const, text: r.text };
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    return { ok: false as const, code: err.code, message: err.message, details: err.details as { reason?: string; found?: string[] } | undefined };
  }
}
const refusedFor = async (data: Uint8Array, kind: string) => {
  const r = await read(data);
  expect(r, JSON.stringify(r)).toMatchObject({ ok: false, code: "file_type", details: { reason: "active_content" } });
  expect(r.ok === false && r.details?.found).toContain(kind);
  return r;
};

// ------------------------------------------------------------------ names

describe("a visitor's file name on a disk and in a mail (unit)", () => {
  it("shows the visitor's name and saves the file under one that every system and mail program takes", () => {
    // The colon of "con.pdf:evil.exe" names an NTFS alternate stream: a program would write the PDF out of sight,
    // inside an empty "con.pdf". The name read keeps it; the name saved has none, and "con" is no device.
    expect(storedName("con.pdf:evil.exe", PDF)).toBe("con.pdf:evil.pdf");
    expect(fileName("con.pdf:evil.exe", PDF)).toBe("_con.pdf_evil.pdf");
    expect(storedName("Verbale 10:30.pdf", PDF)).toBe("Verbale 10:30.pdf");
    expect(fileName("Verbale 10:30.pdf", PDF)).toBe("Verbale 10_30.pdf");
    // Every character Windows refuses in a name.
    expect(fileName('a<b>c|d?e*f"g.pdf', PDF)).toBe("a_b_c_d_e_f_g.pdf");
    // Devices, also with an extension or a space before it, in any case and with the superscript digits Windows reads.
    expect(fileName("CON.pdf", PDF)).toBe("_CON.pdf");
    expect(fileName("lpt1", "text/plain")).toBe("_lpt1.txt");
    expect(fileName("nul .txt", "text/plain")).toBe("_nul .txt");
    expect(fileName("COM\u00b9.txt", "text/plain")).toBe("_COM\u00b9.txt");
    expect(fileName("conout$.csv", "text/csv")).toBe("_conout$.csv");
    expect(fileName("console.pdf", PDF)).toBe("console.pdf");
    // A name that is only dots and an extension would be hidden, or have none.
    expect(fileName(".pdf", PDF)).toBe("file.pdf");
    expect(fileName("...nascosto.pdf", PDF)).toBe("nascosto.pdf");
    expect(fileName(null, PDF)).toBe("file.pdf");
    expect(fileName("::", PDF)).toBe("__.pdf");
    // Long names fit the 255 bytes most disks allow, with their extension.
    const long = fileName(`${"文件".repeat(150)}.pdf`, PDF);
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(200);
    expect(long).toMatch(/^(文件)+文?\.pdf$/);
    // Names already safe are kept as they are.
    for (const [n, type] of [["Fattura_fdp.pdf", PDF], ["domanda.docx", DOCX], ["foto.JPEG", "image/jpeg"], ["note v2.1.txt", "text/plain"], ["l'atto «finale».pdf", PDF]]) expect(fileName(n, type!)).toBe(n);
  });

  it("drops what no one sees in a name: control characters of both ranges, line separators, half an emoji", () => {
    expect(cleanName("a\u0085b\u009bc\u2028d\u2029e")).toBe("abcde");
    // Cut at 200 characters, never inside a character (half an emoji is not text a database or a disk keeps).
    const cut = cleanName(`${"a".repeat(199)}\u{1F600}b`)!;
    expect(cut).toBe(`${"a".repeat(199)}\u{1F600}`);
    expect(Buffer.from(cut).toString()).toBe(cut);
  });

  it("serves a file under the safe name, the visitor's name spelled for browsers that read it", async () => {
    const res = attachmentResponse({ mediaType: PDF, name: "con.pdf:evil.exe", data: Buffer.from("%PDF-1.4") }, "no-store");
    const cd = res.headers.get("content-disposition")!;
    expect(cd).toContain('filename="_con.pdf_evil.pdf"');
    expect(cd).toContain("filename*=UTF-8''_con.pdf_evil.pdf");
    expect(cd).not.toContain(":");
    // An apostrophe ends the charset part of filename*: it is escaped there.
    const apostrophe = attachmentResponse({ mediaType: PDF, name: "l'atto «finale».pdf", data: Buffer.from("%PDF-1.4") }, "no-store").headers.get("content-disposition")!;
    expect(apostrophe).toContain("filename*=UTF-8''l%27atto%20%C2%ABfinale%C2%BB.pdf");
    expect(apostrophe).toContain(`filename="l'atto _finale_.pdf"`);
  });
});

// ------------------------------------------------------------------ Word files

describe("Word files with active content (unit)", () => {
  it("takes a Word file with a picture, a link, a chart's workbook and a template on the author's own disk", async () => {
    const plain = await read(docx({ settingsRels: [rel("rId1", `${R}attachedTemplate`, "file:///C:/Users/Ufficio/AppData/Roaming/Microsoft/Templates/Normal.dotm", true)] }));
    expect(plain).toMatchObject({ ok: true });
    expect(plain.ok && plain.text).toContain(TEXT);
    // Stored entries (no compression) are read the same.
    expect(await read(docx({ zip: { store: true } }))).toMatchObject({ ok: true });
    // An embedded font: Word scrambles its first bytes, so they say nothing (here they read as a program's).
    expect(await read(docx({ parts: [["word/fonts/font1.odttf", EXE]] }))).toMatchObject({ ok: true });
  });

  it("refuses macros: the VBA project, its data, a macro-enabled main part, under any spelling of the name", async () => {
    const r = await refusedFor(docx({ parts: [["word/vbaProject.bin", CFB]], docRels: [rel("rId9", `${MSR}vbaProject`, "vbaProject.bin")] }), "macros");
    expect(r.ok === false && r.message).toMatch(/macros/);
    // The plan's own case: a .docm saved as .docx, its main part says so even without the project.
    await refusedFor(docx({ main: "application/vnd.ms-word.document.macroEnabled.main+xml" }), "macros");
    await refusedFor(docx({ parts: [["WORD\\VBAPROJECT.BIN", CFB]] }), "macros");
    await refusedFor(docx({ parts: [["word/vbaData.xml", `${XML}<wne:vbaSuppData xmlns:wne="http://schemas.microsoft.com/office/word/2006/wordml"/>`]] }), "macros");
    // A VBA project at a picture's name is still one: its relationship says what it is.
    await refusedFor(docx({ parts: [["word/media/image2.png", PNG]], docRels: [rel("rId9", `${MSR}vbaProject`, "media/image2.png")] }), "macros");
  });

  it("refuses programs inside, by their name or by their first bytes", async () => {
    // Plan 1113: a Word file with an extra word/media/*.exe.
    await refusedFor(docx({ parts: [["word/media/evil.exe", EXE]] }), "program");
    for (const n of ["customXml/run.js", "word/media/a.hta", "docProps/x.ps1", "word/media/setup.MSI", "word/b.lnk"]) await refusedFor(docx({ parts: [[n, "x"]] }), "program");
    // A program named as a picture.
    await refusedFor(docx({ parts: [["word/media/image2.png", EXE]] }), "program");
    // Linux and Mac programs.
    await refusedFor(docx({ parts: [["word/media/image2.png", Buffer.from("7f454c460201010000000000", "hex")]] }), "program");
    await refusedFor(docx({ parts: [["word/media/image2.png", Buffer.from("cffaedfe07000001", "hex")]] }), "program");
  });

  it("refuses embedded objects and ActiveX controls, also stored under other names", async () => {
    // An OLE object: it can wrap any file, which opens with a double click.
    await refusedFor(docx({ parts: [["word/embeddings/oleObject1.bin", CFB]], docRels: [rel("rId9", `${R}oleObject`, "embeddings/oleObject1.bin")] }), "embedded_object");
    // One stored as a picture, found by its bytes and by its relationship.
    await refusedFor(docx({ parts: [["word/media/image2.png", CFB]] }), "embedded_object");
    await refusedFor(docx({ docRels: [rel("rId9", `${R}oleObject`, "media/image1.png")] }), "embedded_object");
    // An embedded document of the older formats, which may carry macros of its own; any file embedded but a document.
    await refusedFor(docx({ parts: [["word/embeddings/Microsoft_Word_97_-_2003_Document1.doc", CFB]] }), "embedded_object");
    await refusedFor(docx({ parts: [["word/embeddings/allegato.pdf", "%PDF-1.4\n%%EOF"]] }), "embedded_object");
    // ActiveX.
    await refusedFor(
      docx({
        parts: [
          ["word/activeX/activeX1.xml", `${XML}<ax:ocx xmlns:ax="http://schemas.microsoft.com/office/2006/activeX" ax:classid="{8BD21D40-EC42-11CE-9E0D-00AA006002F3}"/>`],
          ["word/activeX/_rels/activeX1.xml.rels", rels(rel("rId1", `${MSR}activeXControlBinary`, "activeX1.bin"))],
          ["word/activeX/activeX1.bin", CFB],
        ],
        docRels: [rel("rId9", `${R}control`, "activeX/activeX1.xml")],
      }),
      "activex",
    );
    // A control's part alone, or a control's relationship to a part of another name.
    await refusedFor(docx({ parts: [["word/activeX/activeX1.xml", `${XML}<ax:ocx xmlns:ax="http://schemas.microsoft.com/office/2006/activeX"/>`]] }), "activex");
    await refusedFor(docx({ docRels: [rel("rId9", `${R}control`, "media/image1.png")] }), "activex");
    // A macro-enabled workbook embedded, whatever it holds.
    await refusedFor(docx({ parts: [["word/embeddings/Microsoft_Excel_Macro-Enabled_Worksheet.xlsm", workbook()]] }), "macros");
    // Macros inside the chart's workbook.
    await refusedFor(docx({ parts: [["word/embeddings/Microsoft_Excel_Worksheet.xlsx", workbook([["xl/vbaProject.bin", CFB]])]] }), "macros");
    // A workbook inside a workbook inside the document, with a program at the bottom.
    const deep = workbook([["xl/embeddings/inner.xlsx", workbook([["xl/media/tool.exe", EXE]])]]);
    await refusedFor(docx({ parts: [["word/embeddings/Microsoft_Excel_Worksheet.xlsx", deep]] }), "program");
    // Deeper than three documents: not checked, so refused.
    const deeper = workbook([["xl/embeddings/a.xlsx", workbook([["xl/embeddings/b.xlsx", workbook()]])]]);
    await refusedFor(docx({ parts: [["word/embeddings/Microsoft_Excel_Worksheet.xlsx", deeper]] }), "embedded_object");
  });

  it("refuses what a Word file loads from elsewhere when it opens: a template or an object on another machine", async () => {
    for (const target of ["https://example.org/modello.dotm", "\\\\server.example.org\\modelli\\comune.dotm", "file://server.example.org/modelli/comune.dotm", "file:///%5C%5Cserver%5Cmodelli%5Ccomune.dotm"]) {
      await refusedFor(docx({ settingsRels: [rel("rId1", `${R}attachedTemplate`, target, true)] }), "remote_content");
    }
    // An object linked on a web page (the way of CVE-2022-30190), and a frame.
    await refusedFor(docx({ docRels: [rel("rId9", `${R}oleObject`, "https://example.org/pagina.html!", true)] }), "remote_content");
    await refusedFor(docx({ docRels: [rel("rId9", `${R}oleObject`, "mhtml:https://example.org/x!x-usc:https://example.org/y", true)] }), "remote_content");
    await refusedFor(docx({ docRels: [rel("rId9", `${R}frame`, "https://example.org/f.docx", true)] }), "remote_content");
    // A linked object runs what it links to, also on the reader's own disk.
    await refusedFor(docx({ docRels: [rel("rId9", `${R}oleObject`, "file:///C:/Windows/System32/cmd.exe", true)] }), "remote_content");
    // Written otherwise, the same: an entity in the type, single quotes, a prefix, UTF-16.
    await refusedFor(docx({ docRels: [`<Relationship Id='rId9' TargetMode='External' Target='https://example.org/p.html!' Type='${R}ole&#x4F;bject'/>`] }), "remote_content");
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(rels(rel("rId1", `${R}attachedTemplate`, "https://example.org/m.dotm", true)).replace("UTF-8", "UTF-16"), "utf16le")]);
    await refusedFor(docx({ settingsRels: [], parts: [["word/_rels/settings.xml.rels", utf16]] }), "remote_content");
    const prefixed = `${XML}<pr:Relationships xmlns:pr="http://schemas.openxmlformats.org/package/2006/relationships"><pr:Relationship Id="rId1" Type="${R}attachedTemplate" Target="https://example.org/m.dotm" TargetMode="External"/></pr:Relationships>`;
    await refusedFor(docx({ settingsRels: [], parts: [["word/_rels/settings.xml.rels", prefixed]] }), "remote_content");
    // A link a person clicks is no such thing.
    expect(await read(docx({ docRels: [rel("rId9", `${R}hyperlink`, "https://example.org/a.html", true)] }))).toMatchObject({ ok: true });
  });

  it("refuses a Word file it cannot check whole: hidden entries, two parts of one name, a header that says another name", async () => {
    const hidden = docx({ parts: [["word/vbaProject.bin", CFB]], zip: { hide: ["word/vbaProject.bin"] } });
    const twice = Uint8Array.from(zipFile([...unzip(docx()), ["word/document.xml", `${XML}<w:document ${W}/>`]]));
    const renamed = docx({ parts: [["word/media/image2.png", CFB]], zip: { localName: { "word/media/image2.png": "word/vbaProject.bin" } } });
    for (const data of [hidden, twice, renamed]) {
      // Also for a person, who would open the file in Word (before, such a file was taken without its text).
      for (const textOptional of [false, true]) expect(await read(data, textOptional)).toMatchObject({ ok: false, code: "file_unreadable" });
    }
    expect(await read(Uint8Array.from(Buffer.from("PK\x03\x04 not a zip", "latin1")))).toMatchObject({ ok: false });
    // Relationships this reader cannot follow the way Word does: a value without quotes, an entity of a declared type.
    const unquoted = docx({ docRels: [`<Relationship Id=rId9 Type="${R}oleObject" Target="https://example.org/x" TargetMode="External"/>`] });
    const doctype = docx({ settingsRels: [], parts: [["word/_rels/settings.xml.rels", `${XML}<!DOCTYPE r [<!ENTITY t "attachedTemplate">]><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("rId1", `${R}&t;`, "https://example.org/m.dotm", true)}</Relationships>`]] });
    // Also for a person: no reader of the text would stop them then.
    for (const data of [unquoted, doctype]) for (const textOptional of [false, true]) expect(await read(data, textOptional)).toMatchObject({ ok: false, code: "file_unreadable" });
    // A ZIP that holds no Word document.
    expect(await read(Uint8Array.from(zipFile([["payload.txt", "x"]])))).toMatchObject({ ok: false, code: "file_type" });
  });

  it("says each kind found once, and refuses a file with macros for a person too", async () => {
    const data = docx({ parts: [["word/vbaProject.bin", CFB], ["word/media/evil.exe", EXE], ["word/embeddings/oleObject1.bin", CFB]] });
    const r = await read(data, true);
    expect(r).toMatchObject({ ok: false, code: "file_type", details: { reason: "active_content" } });
    expect(r.ok === false && [...(r.details?.found ?? [])].sort()).toEqual(["embedded_object", "macros", "program"]);
    // Whoever runs the server reads it in the log, with what was found.
    const said: unknown[][] = [];
    const log = { warn: (...a: unknown[]) => said.push(a), info: (...a: unknown[]) => said.push(a) };
    await readFileText(data, { name: "x.docx", contentType: DOCX, log }).catch(() => null);
    expect(said).toEqual([[{ found: ["macros", "embedded_object", "program"], bytes: data.length }, expect.stringContaining("active content")]]);
    expect(await checkWordFile(Buffer.from(docx()))).toBeNull();
  });
});

/** The entries of a ZIP built above, back as parts (to build a variant of it). */
function unzip(b: Uint8Array): Part[] {
  const buf = Buffer.from(b);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const parts: Part[] = [];
  let at = buf.readUInt32LE(end + 16);
  for (let k = 0; k < buf.readUInt16LE(end + 10); k++) {
    const nameLen = buf.readUInt16LE(at + 28);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    const size = buf.readUInt32LE(at + 20);
    const local = buf.readUInt32LE(at + 42);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    parts.push([name, buf.readUInt16LE(at + 10) === 8 ? inflate(data) : data]);
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return parts;
}

// ------------------------------------------------------------------ through the API

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://comune.example.org";

class Reader implements ChatModel {
  readonly provider = "test";
  readonly model = "reader";
  readonly id = "reader";
  available() {
    return true;
  }
  async *stream(_req: ChatRequest): AsyncIterable<ChatChunk> {
    yield { type: "text", text: "ok" };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("attachment names and Word files through the API (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let widgetId: string;

  const req = (method: string, path: string, opts: { token?: string; body?: unknown; raw?: Uint8Array; type?: string } = {}) =>
    app.request(path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(opts.raw ? { "content-type": opts.type ?? "application/octet-stream" } : {}),
      },
      body: opts.raw ? opts.raw : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  const upload = (token: string, conv: string, data: Uint8Array, name: string, type: string) =>
    req("POST", `/v1/conversations/${conv}/attachments?name=${encodeURIComponent(name)}`, { token, raw: data, type });

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: process.env.TEST_LOG ?? "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(new Reader(), ["standard"]);
    s = createServices(cfg, { sql, log: createLogger((process.env.TEST_LOG ?? "silent") as "silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Comune di esempio");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    const assistantId = (await admin("POST", "/assistants", { name: "Sportello", followUps: false, queryRewrite: false }, 201)).id;
    widgetId = (await admin("POST", "/widgets", { assistantId, name: "Portale", allowedOrigins: [ORIGIN], features: { attachments: true } }, 201)).widget.id;
    for (let i = 0; i < 40; i++) {
      const c = await json(req("GET", `/v1/widgets/${widgetId}/config`));
      if (c.features.attachments) break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("keeps the visitor's name to read, saves under a safe one, and every answer carries the server's name", async () => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: "safety-visitor-aaaaaaaaaaaa" } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const pdf = await json(upload(token, conv, Uint8Array.from(readFileSync(new URL("./fixtures/returns.pdf", import.meta.url))), "Verbale 10:30.exe", PDF), 201);
    expect(pdf).toMatchObject({ mediaType: PDF, name: "Verbale 10:30.pdf" });
    // A Word file with a program inside: refused with its reason, and nothing is stored.
    const bad = await json(upload(token, conv, docx({ parts: [["word/media/evil.exe", EXE]] }), "domanda.docx", DOCX), 400);
    expect(bad.error).toMatchObject({ code: "file_type", details: { reason: "active_content", found: ["program"] } });
    const good = await json(upload(token, conv, docx(), "domanda.docx", DOCX), 201);
    expect(good.name).toBe("domanda.docx");
    expect((await sql`SELECT count(*)::int AS n FROM attachments WHERE conversation_id = ${conv}`)[0]!.n).toBe(2);
    // An upload stored under an older rule (a C1 control in its name): the question carries the server's name.
    await sql`UPDATE attachments SET name = ${"Verbale\u0085 10:30.exe"} WHERE id = ${pdf.id}`;
    const run = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "Ecco", attachmentIds: [pdf.id, good.id] } }), 202);
    expect(run.userMessage.attachments.map((a: { name: string }) => a.name)).toEqual(["Verbale 10:30.pdf", "domanda.docx"]);
    const [stored] = await sql<{ attachments: { name: string }[] }[]>`SELECT attachments FROM messages WHERE id = ${run.userMessage.id}`;
    expect(stored!.attachments.map((a) => a.name)).toEqual(["Verbale 10:30.pdf", "domanda.docx"]);
    const team = await admin("GET", `/conversations/${conv}/messages`);
    expect(team.items.find((m: { id: string }) => m.id === run.userMessage.id)?.attachments.map((a: { name: string }) => a.name)).toEqual(["Verbale 10:30.pdf", "domanda.docx"]);
    // Saved by the team and by the visitor under the safe name.
    for (const r of [await req("GET", `/v1/admin/conversations/${conv}/attachments/${pdf.id}`, { token: adminKey }), await req("GET", `/v1/conversations/${conv}/attachments/${pdf.id}`, { token })]) {
      expect(r.status).toBe(200);
      expect(r.headers.get("content-disposition")).toContain('filename="Verbale 10_30.pdf"');
    }
  });
});
