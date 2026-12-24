/**
 * 1.0.50: what a picture says besides itself (GPS, camera, dates) is not stored; files can be sent alone, without words
 * made up for the visitor; and a visitor can send files to the person handling the conversation.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { contentProblem, zipNames } from "../src/attachments/attachments.js";
import { ImageRefused, withoutMetadata } from "../src/attachments/metadata.js";
import { cleanName, storedName } from "../src/attachments/names.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { messages } from "../src/i18n/messages.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const bytes = (...parts: (number[] | string | Uint8Array)[]) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : [...p])));
const has = (b: Uint8Array, text: string) => Buffer.from(b).includes(Buffer.from(text, "latin1"));
const seg = (marker: number, body: Uint8Array | number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
/** A baseline frame header of 1×1 pixels (or the size given), one component. */
const sof = (w = 1, h = 1) => seg(0xc0, [8, h >> 8, h & 0xff, w >> 8, w & 0xff, 1, 1, 0x11, 0]);
/** Why withoutMetadata refused a picture, or null when it took it. */
const refused = (b: Uint8Array, type: Parameters<typeof withoutMetadata>[1]) => {
  try {
    withoutMetadata(b, type);
    return null;
  } catch (err) {
    if (err instanceof ImageRefused) return err.reason;
    throw err;
  }
};

/** A JPEG as a phone writes it: JFIF, EXIF with the orientation and a GPS position, XMP, a comment, an ICC profile, then the picture. */
function phoneJpeg(orientation = 6): Uint8Array {
  // Big-endian TIFF: IFD0 with the orientation and a pointer to the GPS directory, which holds "GPSPOS-45.69N-9.67E".
  const gps = Buffer.from("GPSPOS-45.69N-9.67E", "latin1");
  const tiff = [
    ...[0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8],
    ...[0, 2],
    ...[0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0],
    ...[0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 38],
    ...[0, 0, 0, 0],
    ...gps,
  ];
  return bytes(
    [0xff, 0xd8],
    seg(0xe0, bytes("JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0])),
    seg(0xe1, bytes("Exif\0\0", tiff)),
    seg(0xe1, bytes("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>CreatorTool=Phone</x:xmpmeta>")),
    seg(0xe2, bytes("ICC_PROFILE\0", [1, 1, 9, 9, 9])),
    seg(0xed, bytes("Photoshop 3.0\0IPTC-AUTHOR")),
    seg(0xfe, bytes("COMMENT-SECRET")),
    seg(0xdb, [0, ...Array(64).fill(1)]),
    sof(),
    seg(0xda, [1, 1, 0, 0, 63, 0]),
    [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9],
  );
}

const crc = () => [0, 0, 0, 0];
const chunk = (type: string, data: Uint8Array | number[]) => [...[0, 0, 0, data.length].map((x, i) => (i === 3 ? data.length & 0xff : 0)), ...Buffer.from(type), ...data, ...crc()];
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe("metadata of pictures (unit)", () => {
  it("drops EXIF with its GPS position, XMP, IPTC and comments from a JPEG, keeps colour, orientation and the picture", () => {
    const src = phoneJpeg(6);
    const out = withoutMetadata(src, "image/jpeg");
    for (const gone of ["GPSPOS", "xmpmeta", "IPTC-AUTHOR", "COMMENT-SECRET"]) expect(has(out, gone), gone).toBe(false);
    expect(has(out, "JFIF")).toBe(true);
    expect(has(out, "ICC_PROFILE")).toBe(true);
    // The orientation comes back as a one-tag EXIF right after JFIF, so the photo still shows upright.
    const exif = Buffer.from(out).indexOf(Buffer.from("Exif\0\0", "latin1"));
    expect(exif).toBeGreaterThan(Buffer.from(out).indexOf(Buffer.from("JFIF", "latin1")));
    expect([...out.subarray(exif + 6, exif + 6 + 26)]).toEqual([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
    // The picture (from the start of scan to the end) is byte for byte the same.
    const sos = (b: Uint8Array) => Buffer.from(b).subarray(Buffer.from(b).indexOf(Buffer.from([0xff, 0xda])));
    expect(sos(out).equals(sos(src))).toBe(true);
    // Upright already: no EXIF at all.
    expect(has(withoutMetadata(phoneJpeg(1), "image/jpeg"), "Exif")).toBe(false);
  });

  it("refuses a JPEG of nothing but tiny markers, and reads one with a few of them", () => {
    const markers = (n: number) => new Uint8Array(n * 2).map((_, i) => (i % 2 ? 0xd0 + ((i >> 1) % 8) : 0xff));
    const photo = phoneJpeg(1);
    const at = (n: number) => bytes([0xff, 0xd8], markers(n), photo.subarray(2));
    expect(() => withoutMetadata(at(20_000), "image/jpeg")).toThrow();
    expect(has(withoutMetadata(at(20), "image/jpeg"), "JFIF")).toBe(true);
  });

  it("drops text, eXIf and time chunks from a PNG", () => {
    const src = bytes(
      PNG_SIG,
      chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]),
      chunk("tEXt", bytes("Author\0Mario Rossi")),
      chunk("eXIf", bytes("MM\0*GPSPOS")),
      chunk("iTXt", bytes("XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta/>")),
      chunk("tIME", [7, 234, 12, 14, 10, 0, 0]),
      chunk("IDAT", [1, 2, 3]),
      chunk("IEND", []),
    );
    const out = withoutMetadata(src, "image/png");
    for (const gone of ["Mario Rossi", "GPSPOS", "xmpmeta", "tIME"]) expect(has(out, gone), gone).toBe(false);
    for (const kept of ["IHDR", "IDAT", "IEND"]) expect(has(out, kept), kept).toBe(true);
    expect(out.length).toBe(8 + 25 + 15 + 12);
  });

  it("drops the EXIF and XMP chunks of a WebP and their flags", () => {
    const le = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
    const c = (type: string, data: number[]) => [...Buffer.from(type), ...le(data.length), ...data, ...(data.length & 1 ? [0] : [])];
    const body = [...Buffer.from("WEBP"), ...c("VP8X", [0x0c | 0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...c("VP8 ", [1, 2, 3, 4]), ...c("EXIF", [...Buffer.from("GPSPOS")]), ...c("XMP ", [...Buffer.from("<x:xmpmeta/>")])];
    const src = Uint8Array.from([...Buffer.from("RIFF"), ...le(body.length), ...body]);
    const out = withoutMetadata(src, "image/webp");
    expect(has(out, "GPSPOS") || has(out, "xmpmeta")).toBe(false);
    expect(Buffer.from(out).readUInt32LE(4)).toBe(out.length - 8);
    // EXIF and XMP flags off, the alpha flag kept.
    expect(out[20]).toBe(0x10);
  });

  it("drops comments and foreign application blocks from a GIF, keeps the loop count", () => {
    const src = bytes(
      "GIF89a",
      [1, 0, 1, 0, 0x80, 0, 0],
      [0, 0, 0, 255, 255, 255],
      [0x21, 0xff, 11],
      "NETSCAPE2.0",
      [3, 1, 0, 0, 0],
      [0x21, 0xfe, 14],
      "COMMENT-SECRET",
      [0],
      [0x21, 0xff, 11],
      "XMP DataXMP",
      [5],
      "<xmp>",
      [0],
      [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0],
      [0x3b],
    );
    const out = withoutMetadata(src, "image/gif");
    expect(has(out, "COMMENT-SECRET") || has(out, "XMP Data")).toBe(false);
    expect(has(out, "NETSCAPE2.0")).toBe(true);
    expect(out.at(-1)).toBe(0x3b);
  });

  it("follows a JPEG past its first scan: metadata between scans, after the end, or outside segments goes", () => {
    const scan = (data: number[]) => [...seg(0xda, [1, 1, 0, 0, 63, 0]), ...data];
    // Progressive: an APP1 between two scans (coded data with a stuffed 0xFF00 and a restart marker).
    const progressive = bytes([0xff, 0xd8], seg(0xdb, [0, 1]), sof(), scan([1, 0xff, 0x00, 2, 0xff, 0xd0, 3]), seg(0xe1, bytes("Exif\0\0GPSPOS-1")), scan([4, 5]), [0xff, 0xd9]);
    const out = withoutMetadata(progressive, "image/jpeg");
    expect(has(out, "GPSPOS")).toBe(false);
    expect([...out]).toEqual([...bytes([0xff, 0xd8], seg(0xdb, [0, 1]), sof(), scan([1, 0xff, 0x00, 2, 0xff, 0xd0, 3]), scan([4, 5]), [0xff, 0xd9])]);
    // A second picture with its own EXIF after the end (MPO), a trailer, stray bytes before a marker.
    const plain = bytes([0xff, 0xd8], seg(0xdb, [0, 1]), sof(), scan([1, 2]), [0xff, 0xd9]);
    const mpo = bytes(plain, [0xff, 0xd8], seg(0xe1, bytes("Exif\0\0GPSPOS-2")), scan([7]), [0xff, 0xd9], "TRAILER-VIDEO");
    expect([...withoutMetadata(mpo, "image/jpeg")]).toEqual([...plain]);
    const stray = bytes([0xff, 0xd8], [0x00, 0x11], seg(0xe1, bytes("Exif\0\0GPSPOS-3")), seg(0xdb, [0, 1]), sof(), scan([1, 2]), [0xff, 0xd9]);
    expect([...withoutMetadata(stray, "image/jpeg")]).toEqual([...plain]);
  });

  it("keeps only the chunks that draw a PNG or a WebP, and nothing after their end", () => {
    const src = bytes(PNG_SIG, chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]), chunk("caBX", bytes("c2pa-AUTHOR")), chunk("prVt", bytes("PRIVATE")), chunk("pHYs", [0, 0, 11, 19, 0, 0, 11, 19, 1]), chunk("IDAT", [1, 2, 3]), chunk("IEND", []), "AFTER-END");
    const out = withoutMetadata(src, "image/png");
    for (const gone of ["c2pa-AUTHOR", "PRIVATE", "AFTER-END"]) expect(has(out, gone), gone).toBe(false);
    for (const kept of ["IHDR", "pHYs", "IDAT", "IEND"]) expect(has(out, kept), kept).toBe(true);
    const le = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
    const c = (type: string, data: number[]) => [...Buffer.from(type), ...le(data.length), ...data, ...(data.length & 1 ? [0] : [])];
    const body = [...Buffer.from("WEBP"), ...c("VP8 ", [1, 2, 3, 4]), ...c("C2PA", [...Buffer.from("GPS-AUTHOR")])];
    const webp = Uint8Array.from([...Buffer.from("RIFF"), ...le(body.length), ...body, ...Buffer.from("AFTER-END")]);
    const w = withoutMetadata(webp, "image/webp");
    expect(has(w, "GPS-AUTHOR") || has(w, "AFTER-END")).toBe(false);
    expect(Buffer.from(w).readUInt32LE(4)).toBe(w.length - 8);
    expect(has(w, "VP8 ")).toBe(true);
    const gif = bytes("GIF89a", [1, 0, 1, 0, 0, 0, 0], [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0], [0x3b], "AFTER-END");
    expect(has(withoutMetadata(gif, "image/gif"), "AFTER-END")).toBe(false);
  });

  it("cuts a picture where its structure cannot be followed, keeping only what was walked; refuses one with nothing left to draw", () => {
    const scan = (data: number[]) => [...seg(0xda, [1, 1, 0, 0, 63, 0]), ...data];
    // A progressive photo cut inside a segment after its first scan (EXIF in what follows): the first scan stays, with an end.
    const first = bytes([0xff, 0xd8], seg(0xdb, [0, 1]), sof(), scan([1, 2]));
    const cut = bytes(first, [0xff, 0xe1, 0x40, 0x00], "Exif\0\0GPSPOS-CUT");
    expect([...withoutMetadata(cut, "image/jpeg")]).toEqual([...first, 0xff, 0xd9]);
    // A wrong segment length (too long, too short) before the picture: nothing of it is kept, the picture is refused.
    const exif = seg(0xe1, bytes("Exif\0\0GPSPOS-LEN"));
    const tooLong = bytes([0xff, 0xd8], exif.map((x, i) => (i === 2 ? 0x7f : x)), seg(0xdb, [0, 1]), sof(), scan([1]), [0xff, 0xd9]);
    const tooShort = bytes([0xff, 0xd8], seg(0xdb, [0, 1]), [0xff, 0xc0, 0, 1], sof(), scan([1]), [0xff, 0xd9]);
    expect(refused(tooLong, "image/jpeg")).toBe("damaged");
    expect(refused(tooShort, "image/jpeg")).toBe("damaged");
    // A scan before any frame, or a file that ends in its header.
    expect(refused(bytes([0xff, 0xd8], scan([1]), [0xff, 0xd9]), "image/jpeg")).toBe("damaged");
    expect(refused(bytes([0xff, 0xd8, 0xff, 0xe1, 0x40, 0x00], "short"), "image/jpeg")).toBe("damaged");
    // PNG: a chunk cut short after the picture data goes with what follows; IEND goes back on. Cut before any data: refused.
    const ihdr = chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
    const pngCut = bytes(PNG_SIG, ihdr, chunk("IDAT", [1, 2, 3]), [0, 0, 0, 40], "tEXtAuthor\0GPSPOS");
    const pngOut = withoutMetadata(pngCut, "image/png");
    expect(has(pngOut, "GPSPOS")).toBe(false);
    expect([...pngOut]).toEqual([...bytes(PNG_SIG, ihdr, chunk("IDAT", [1, 2, 3])), 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
    expect(refused(bytes(PNG_SIG, ihdr, chunk("tEXt", bytes("GPSPOS")), [0, 0, 0, 40], "IDAT"), "image/png")).toBe("damaged");
    expect(refused(bytes(PNG_SIG, chunk("tEXt", bytes("GPSPOS")), ihdr, chunk("IDAT", [1])), "image/png")).toBe("damaged");
    // WebP: the picture complete, the EXIF after it cut; or the picture itself cut (refused).
    const le = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
    const c = (type: string, data: number[]) => [...Buffer.from(type), ...le(data.length), ...data, ...(data.length & 1 ? [0] : [])];
    const riff = (body: number[], declared = body.length + 4) => Uint8Array.from([...Buffer.from("RIFF"), ...le(declared), ...Buffer.from("WEBP"), ...body]);
    const vp8 = c("VP8 ", [1, 2, 3, 4]);
    const webpCut = riff([...vp8, ...Buffer.from("EXIF"), ...le(100), ...Buffer.from("GPSPOS")], 4 + vp8.length + 8 + 100);
    const webpOut = withoutMetadata(webpCut, "image/webp");
    expect(has(webpOut, "GPSPOS")).toBe(false);
    expect([...webpOut]).toEqual([...riff(vp8)]);
    expect(refused(riff([...c("EXIF", [...Buffer.from("GPSPOS")]), ...Buffer.from("VP8 "), ...le(100), 1, 2]), "image/webp")).toBe("damaged");
    // GIF: an extension cut after the first frame; an unknown block; no frame at all.
    const frame = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0];
    const gifHead = bytes("GIF89a", [1, 0, 1, 0, 0, 0, 0]);
    expect([...withoutMetadata(bytes(gifHead, frame, [0x21, 0xfe, 40], "GPSPOS"), "image/gif")]).toEqual([...bytes(gifHead, frame, [0x3b])]);
    expect([...withoutMetadata(bytes(gifHead, frame, [0x99], "GPSPOS", [0x3b]), "image/gif")]).toEqual([...bytes(gifHead, frame, [0x3b])]);
    expect(refused(bytes(gifHead, [0x21, 0xfe, 6], "GPSPOS", [0], [0x2c, 0, 0]), "image/gif")).toBe("damaged");
    // A picture without metadata is returned as it is.
    const plain = bytes([0xff, 0xd8], seg(0xdb, [0, 1]), sof(), seg(0xda, [1, 1, 0, 0, 63, 0]), [1, 0xff, 0xd9]);
    expect(withoutMetadata(plain, "image/jpeg")).toBe(plain);
  });

  it("keeps JFIF but not its thumbnail extension (JFXX), and Adobe's APP14 but no other", () => {
    const scan = [...seg(0xda, [1, 1, 0, 0, 63, 0]), 1];
    const src = bytes(
      [0xff, 0xd8],
      seg(0xe0, bytes("JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0])),
      seg(0xe0, bytes("JFXX\0", [0x10], "THUMB-GPSPOS")),
      seg(0xe0, bytes("NOTJFIF-GPSPOS")),
      seg(0xee, bytes("Adobe", [0, 100, 0, 0, 0, 0, 1])),
      seg(0xee, bytes("Other-GPSPOS")),
      seg(0xdb, [0, 1]),
      sof(),
      scan,
      [0xff, 0xd9],
    );
    const out = withoutMetadata(src, "image/jpeg");
    expect(has(out, "GPSPOS")).toBe(false);
    expect(has(out, "JFIF\0")).toBe(true);
    expect(has(out, "Adobe")).toBe(true);
  });

  it("refuses a picture of more than 50 megapixels (a few bytes can claim billions)", () => {
    const scan = [...seg(0xda, [1, 1, 0, 0, 63, 0]), 1, 0xff, 0xd9];
    expect(refused(bytes([0xff, 0xd8], seg(0xdb, [0, 1]), sof(8000, 8000), scan), "image/jpeg")).toBe("too_large");
    expect(refused(bytes([0xff, 0xd8], seg(0xdb, [0, 1]), sof(8000, 6000), scan), "image/jpeg")).toBeNull();
    const ihdr = (w: number, h: number) => chunk("IHDR", [w >>> 24, (w >> 16) & 0xff, (w >> 8) & 0xff, w & 0xff, h >>> 24, (h >> 16) & 0xff, (h >> 8) & 0xff, h & 0xff, 8, 6, 0, 0, 0]);
    expect(refused(bytes(PNG_SIG, ihdr(100_000, 100_000), chunk("IDAT", [1]), chunk("IEND", [])), "image/png")).toBe("too_large");
    expect(refused(bytes("GIF89a", [0xff, 0xff, 0xff, 0xff, 0, 0, 0], [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0], [0x3b]), "image/gif")).toBe("too_large");
    const le = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
    const vp8x = [...Buffer.from("VP8X"), ...le(10), 0, 0, 0, 0, 0x0f, 0x27, 0, 0x0f, 0x27, 0];
    const body = [...Buffer.from("WEBP"), ...vp8x, ...Buffer.from("VP8 "), ...le(4), 1, 2, 3, 4];
    expect(refused(Uint8Array.from([...Buffer.from("RIFF"), ...le(body.length), ...body]), "image/webp")).toBe("too_large");
  });
});

/** A ZIP archive of stored (uncompressed) entries, as a Word file is one. */
function zip(entries: Record<string, string>): Uint8Array {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(entries)) {
    const n = Buffer.from(name);
    const data = Buffer.from(text);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(n.length, 28);
    dir.writeUInt32LE(at, 42);
    local.push(head, n, data);
    central.push(dir, n);
    at += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(at, 16);
  return Uint8Array.from(Buffer.concat([...local, cd, end]));
}

/** A Windows program, as `MZ…PE`. */
const EXE = Uint8Array.from(Buffer.concat([Buffer.from("MZ\x90\x00\x03\x00\x00\x00", "latin1"), Buffer.alloc(56), Buffer.from("PE\0\0program", "latin1")]));
const DOCX = zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": "<w:document><w:body><w:p><w:r><w:t>Pratica 42</w:t></w:r></w:p></w:body></w:document>" });
const MACRO_DOCX = zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": "<w:document/>", "word/vbaProject.bin": "VBA", "payload.exe": "MZ" });

describe("what a visitor's file is and is called (unit, 1.0.50)", () => {
  it("names a file without direction marks, with the extension of the type stored", () => {
    expect(cleanName("Fattura_\u202Efdp.exe")).toBe("Fattura_fdp.exe");
    expect(cleanName("a\u2066b\u2069c\u200Ed\u200Fe\u061Cf\u202Ag")).toBe("abcdefg");
    expect(storedName("Fattura_\u202Efdp.exe", "application/pdf")).toBe("Fattura_fdp.pdf");
    expect(storedName("invoice.exe", "application/pdf")).toBe("invoice.pdf");
    expect(storedName("evil.pdf", "application/pdf")).toBe("evil.pdf");
    expect(storedName("Relazione.PDF", "application/pdf")).toBe("Relazione.PDF");
    expect(storedName("run.bat", "text/plain")).toBe("run.txt");
    expect(storedName("x.pdf.exe. ", "application/pdf")).toBe("x.pdf.pdf");
    expect(storedName("note v2.1", "text/plain")).toBe("note v2.1.txt");
    expect(storedName("dati.csv", "text/csv")).toBe("dati.csv");
    expect(storedName("README", "text/markdown")).toBe("README.md");
    expect(storedName("foto.jpeg", "image/jpeg")).toBe("foto.jpeg");
    expect(storedName("foto.png", "image/jpeg")).toBe("foto.jpg");
    expect(storedName("macro.docm", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe("macro.docx");
    expect(storedName("..\\..\\x.exe", "image/png")).toBe(".._.._x.png");
    expect(storedName(null, "image/png")).toBeNull();
    expect(storedName("\u202E", "application/pdf")).toBeNull();
  });

  it("takes a file only when its content is what its type says", () => {
    const b = (x: Uint8Array | string) => Buffer.from(x as never);
    expect(contentProblem("pdf", b("%PDF-1.7\n%%EOF"), "application/pdf")).toBeNull();
    expect(contentProblem("pdf", b(EXE), "application/pdf")).not.toBeNull();
    expect(contentProblem("pdf", b("<!doctype html><script>alert(1)</script>"), "application/pdf")).not.toBeNull();
    expect(zipNames(b(DOCX))).toEqual(["[Content_Types].xml", "word/document.xml"]);
    expect(contentProblem("docx", b(DOCX), "")).toBeNull();
    expect(contentProblem("docx", b(MACRO_DOCX), "")).toMatch(/macros/);
    expect(contentProblem("docx", b(zip({ "payload.exe": "MZ" })), "")).not.toBeNull();
    expect(contentProblem("docx", b(Uint8Array.from([...Buffer.from("PK\x03\x04", "latin1"), 1, 2, 3])), "")).not.toBeNull();
    // Text: UTF-8, UTF-16 with its mark, the Western single-byte text of older spreadsheets; not a program or controls.
    expect(contentProblem("text", b("numero;città\r\n42;Bergamo\r\n"), "text/csv")).toBeNull();
    expect(contentProblem("text", Buffer.from("\ufeffnumero;città\r\n", "utf16le"), "text/csv")).toBeNull();
    expect(contentProblem("text", Buffer.from("numero;citt\xe0\r\n\x1a", "latin1"), "text/csv")).toBeNull();
    expect(contentProblem("text", b("@echo off\r\ndel *.*\r\n"), "text/plain")).toBeNull();
    expect(contentProblem("text", b(EXE), "text/plain")).toBe("the file is not text");
    expect(contentProblem("text", Buffer.from("abc\x1b[31mdef", "latin1"), "text/plain")).not.toBeNull();
    expect(contentProblem("markdown", Buffer.from("# a\x81\x8d", "latin1"), "")).not.toBeNull();
    expect(contentProblem("text", Buffer.from("gbk \x81\x8d", "latin1"), "text/plain; charset=gbk")).toBeNull();
  });
});

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://comune.example";

/** Records what each request asked. */
class Recorder implements ChatModel {
  readonly provider = "test";
  readonly model = "rec";
  requests: ChatRequest[] = [];
  constructor(
    readonly id: string,
    readonly vision: boolean,
  ) {}
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    if (!req.tools && req.system.includes("follow-up")) return;
    this.requests.push(req);
    yield { type: "text", text: "ok" };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("files alone and files to a person (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let assistantId: string;
  let widgetId: string;
  const eye = new Recorder("eye", true);
  const blind = new Recorder("blind", false);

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
  const session = async (anonymousId: string, locale?: string) =>
    (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId, ...(locale ? { locale } : {}) } }), 201)).token as string;
  const conversation = async (token: string) => (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
  const upload = (token: string, conv: string, data: Uint8Array, name: string, type = "image/jpeg") =>
    req("POST", `/v1/conversations/${conv}/attachments?name=${encodeURIComponent(name)}`, { token, raw: data, type });
  const settle = async (token: string, runId: string) => {
    for (let i = 0; i < 100; i++) {
      const run = await json(req("GET", `/v1/runs/${runId}`, { token }));
      if (run.status !== "queued" && run.status !== "running") return;
      await new Promise((ok) => setTimeout(ok, 30));
    }
  };
  const configured = async (want: (f: { attachments: boolean; files?: boolean }) => boolean) => {
    for (let i = 0; i < 40; i++) {
      const cfg = await json(req("GET", `/v1/widgets/${widgetId}/config`));
      if (want(cfg.features)) return;
      await new Promise((ok) => setTimeout(ok, 100));
    }
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: process.env.TEST_LOG ?? "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(eye, ["standard"]);
    models.register(blind, ["text-only"]);
    s = createServices(cfg, { sql, log: createLogger((process.env.TEST_LOG ?? "silent") as "silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    assistantId = (await admin("POST", "/assistants", { name: "Sportello", followUps: false, queryRewrite: false }, 201)).id;
    const w = await admin("POST", "/widgets", { assistantId, name: "Portale", allowedOrigins: [ORIGIN], features: { attachments: true } }, 201);
    widgetId = w.widget.id;
    await configured((f) => f.attachments);
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("stores a photo without its GPS position, and the model gets it without it too", async () => {
    const token = await session("person-visitor-aaaaaaaaaaaa");
    const conv = await conversation(token);
    const a = await json(upload(token, conv, phoneJpeg(), "foto.jpg"), 201);
    const [row] = await sql<{ data: Buffer; size: number }[]>`SELECT data, size FROM attachments WHERE id = ${a.id}`;
    expect(has(row!.data, "GPSPOS")).toBe(false);
    expect(row!.size).toBe(row!.data.length);
    expect(a.size).toBe(row!.data.length);
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "Cos'è?", attachmentIds: [a.id] } }), 202);
    await settle(token, r.run.id);
    const turn = eye.requests.at(-1)!.messages.at(-1)!;
    const sent = turn.role === "user" ? (turn.images ?? []) : [];
    expect(sent).toHaveLength(1);
    expect(has(Buffer.from(sent[0]!.data, "base64"), "GPSPOS")).toBe(false);
  });

  it("takes files sent alone: the visitor's message stays empty, the model is asked about them in the visitor's language", async () => {
    const token = await session("person-visitor-bbbbbbbbbbbb", "it-IT");
    const conv = await conversation(token);
    const a = await json(upload(token, conv, phoneJpeg(), "bolletta.jpg"), 201);
    // Neither words nor files: refused.
    await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "" } }), 400);
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "", attachmentIds: [a.id] } }), 202);
    expect(r.userMessage).toMatchObject({ content: "", attachments: [{ id: a.id, name: "bolletta.jpg" }] });
    await settle(token, r.run.id);
    const turn = eye.requests.at(-1)!.messages.at(-1)!;
    expect(turn.role === "user" && turn.content).toContain(messages("it").filesOnly);
    const stored = await json(req("GET", `/v1/conversations/${conv}/messages`, { token }));
    expect(stored.items[0]).toMatchObject({ role: "user", content: "" });
    const list = await admin("GET", `/conversations?limit=50`);
    expect(list.items.find((c: { id: string }) => c.id === conv)?.title).toBe("bolletta.jpg");
  });

  it("sends files to the person handling the chat, also pictures a model could not see; the team can open them", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { features: { attachments: true, attachmentsToPerson: true } }, 200);
    // The assistant's model cannot see pictures: a person can.
    await admin("PATCH", `/assistants/${assistantId}`, { modelAlias: "text-only" }, 200);
    await configured((f) => !f.attachments);
    const token = await session("person-visitor-cccccccccccc");
    const conv = await conversation(token);
    // To the assistant: refused, as before (and a document without text, which no model could read).
    await json(upload(token, conv, phoneJpeg(), "foto.jpg"), 400);
    await admin("PATCH", `/assistants/${assistantId}`, { modelAlias: "standard" }, 200);
    await json(upload(token, conv, Uint8Array.from(Buffer.from("%PDF-1.4\n% scansione senza testo\n%%EOF")), "scansione.pdf", "application/pdf"), 400);
    await admin("PATCH", `/assistants/${assistantId}`, { modelAlias: "text-only" }, 200);
    await admin("POST", `/conversations/${conv}/assign`, { displayName: "Maria" });
    const pic = await json(upload(token, conv, phoneJpeg(), "documento.jpg"), 201);
    const doc = await json(upload(token, conv, Uint8Array.from(Buffer.from("numero pratica,42\n")), "pratica.csv", "text/csv"), 201);
    // A scanned PDF (no text to read) goes to a person all the same; a type no one can open does not.
    const scan = Uint8Array.from(Buffer.from("%PDF-1.4\n% scansione senza testo\n%%EOF"));
    const scanned = await json(upload(token, conv, scan, "scansione.pdf", "application/pdf"), 201);
    expect(scanned).toMatchObject({ mediaType: "application/pdf" });
    await json(upload(token, conv, Uint8Array.from(Buffer.from("MZ\x90\x00program")), "programma.exe", "application/octet-stream"), 400);
    // Neither words nor files: refused; unknown or someone else's upload: refused, nothing stored.
    await json(req("POST", `/v1/conversations/${conv}/messages`, { token, body: { content: "" } }), 400);
    const other = await session("person-visitor-dddddddddddd");
    const otherConv = await conversation(other);
    await admin("POST", `/conversations/${otherConv}/assign`, { displayName: "Maria" });
    await json(req("POST", `/v1/conversations/${otherConv}/messages`, { token: other, body: { content: "mine", attachmentIds: [pic.id] } }), 400);
    // Nothing of the visitor's is stored: only Maria's greeting on taking it over (1.0.51).
    expect((await json(req("GET", `/v1/conversations/${otherConv}/messages`, { token: other }))).items.map((x: { role: string; author?: { name: string } | null }) => [x.role, x.author?.name])).toEqual([["assistant", "Maria"]]);

    const m = await json(req("POST", `/v1/conversations/${conv}/messages`, { token, body: { content: "", attachmentIds: [pic.id, doc.id] } }), 201);
    expect(m).toMatchObject({ role: "user", content: "", attachments: [{ id: pic.id, mediaType: "image/jpeg" }, { id: doc.id, mediaType: "text/csv" }] });
    // Sent once only.
    await json(req("POST", `/v1/conversations/${conv}/messages`, { token, body: { content: "again", attachmentIds: [pic.id] } }), 400);
    // The team sees them on the message, and downloads them with the admin key.
    const team = await admin("GET", `/conversations/${conv}/messages`);
    expect(team.items.find((x: { id: string }) => x.id === m.id)?.attachments).toHaveLength(2);
    const dl = await req("GET", `/v1/admin/conversations/${conv}/attachments/${pic.id}`, { token: adminKey });
    expect(dl.status).toBe(200);
    expect(has(new Uint8Array(await dl.arrayBuffer()), "GPSPOS")).toBe(false);
    // Deleted with the conversation.
    await json(req("DELETE", `/v1/conversations/${conv}`, { token }), 204);
    expect((await sql`SELECT count(*)::int AS n FROM attachments WHERE conversation_id = ${conv}`)[0]!.n).toBe(0);
    await admin("PATCH", `/assistants/${assistantId}`, { modelAlias: "standard" }, 200);
    await admin("PATCH", `/widgets/${widgetId}`, { features: { attachments: true } }, 200);
  });

  it("to a person too, takes only files whose content is their type, named with that type's extension, without direction marks", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { features: { attachments: true, attachmentsToPerson: true } }, 200);
    const token = await session("person-visitor-ffffffffffff");
    const conv = await conversation(token);
    await admin("POST", `/conversations/${conv}/assign`, { displayName: "Maria" });
    const code = async (r: Promise<Response>, status: number) => (await json(r, status)).error.code as string;
    // A program declared as a PDF, under three names; a web page named .pdf; a Word file with macros and a program inside.
    for (const name of ["invoice.exe", "Fattura_\u202Efdp.exe", "evil.pdf"]) expect(await code(upload(token, conv, EXE, name, "application/pdf"), 400), name).toBe("file_type");
    expect(await code(upload(token, conv, Uint8Array.from(Buffer.from("<!doctype html><html><script>alert(1)</script></html>")), "page.pdf", "application/pdf"), 400)).toBe("file_type");
    const docxType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    expect(await code(upload(token, conv, MACRO_DOCX, "macro.docx", docxType), 400)).toBe("file_type");
    expect(await code(upload(token, conv, EXE, "notes.txt", "text/plain"), 400)).toBe("file_type");
    expect((await sql`SELECT count(*)::int AS n FROM attachments WHERE conversation_id = ${conv}`)[0]!.n).toBe(0);
    // A real PDF under that name: stored, listed and downloaded as "Fattura_fdp.pdf"; a script as text is a .txt.
    const pdf = await json(upload(token, conv, Uint8Array.from(Buffer.from("%PDF-1.4\n% scansione\n%%EOF")), "Fattura_\u202Efdp.exe", "application/pdf"), 201);
    expect(pdf).toMatchObject({ mediaType: "application/pdf", name: "Fattura_fdp.pdf" });
    const bat = await json(upload(token, conv, Uint8Array.from(Buffer.from("@echo off\r\ndel *.*\r\n")), "run.bat", "text/plain"), 201);
    expect(bat).toMatchObject({ mediaType: "text/plain", name: "run.txt" });
    const doc = await json(upload(token, conv, DOCX, "domanda.docx", docxType), 201);
    expect(doc.name).toBe("domanda.docx");
    const m = await json(req("POST", `/v1/conversations/${conv}/messages`, { token, body: { content: "", attachmentIds: [pdf.id, bat.id, doc.id] } }), 201);
    expect(m.attachments.map((a: { name: string }) => a.name)).toEqual(["Fattura_fdp.pdf", "run.txt", "domanda.docx"]);
    const list = await admin("GET", `/conversations?limit=50`);
    expect(list.items.find((x: { id: string }) => x.id === conv)?.title).toBe("Fattura_fdp.pdf, run.txt, domanda.docx");
    const dl = await req("GET", `/v1/admin/conversations/${conv}/attachments/${pdf.id}`, { token: adminKey });
    expect(dl.headers.get("content-disposition")).toContain('filename="Fattura_fdp.pdf"');
    // Stored before 1.0.50 under the visitor's name: listed and downloaded under the safe one.
    await sql`UPDATE attachments SET name = ${"Fattura_\u202Efdp.exe"} WHERE id = ${pdf.id}`;
    await sql`UPDATE messages SET attachments = jsonb_set(attachments, '{1,name}', to_jsonb(${"run.bat"}::text)) WHERE id = ${m.id}`;
    const team = await admin("GET", `/conversations/${conv}/messages`);
    expect(team.items.find((x: { id: string }) => x.id === m.id)?.attachments.map((a: { name: string }) => a.name)).toEqual(["Fattura_fdp.pdf", "run.txt", "domanda.docx"]);
    const again = await req("GET", `/v1/admin/conversations/${conv}/attachments/${pdf.id}`, { token: adminKey });
    expect(again.headers.get("content-disposition")).toContain('filename="Fattura_fdp.pdf"');
    expect(again.headers.get("content-disposition")).not.toContain("%E2%80%AE");
    await admin("PATCH", `/widgets/${widgetId}`, { features: { attachments: true } }, 200);
  });

  it("refuses a damaged picture (nothing to draw where it breaks) and stores a cut one without what follows the cut", async () => {
    const token = await session("person-visitor-gggggggggggg");
    const conv = await conversation(token);
    const photo = phoneJpeg();
    // The EXIF segment says it is longer than the file: before 1.0.50 the whole file was stored, GPS included.
    const at = Buffer.from(photo).indexOf(Buffer.from([0xff, 0xe1]));
    const broken = Uint8Array.from(photo);
    broken[at + 2] = 0x7f;
    const r = await json(upload(token, conv, broken, "rotta.jpg"), 400);
    expect(r.error.code).toBe("file_unreadable");
    // Cut in the middle of the picture data: the received part is kept, without the EXIF before it.
    const cut = photo.subarray(0, photo.length - 3);
    const a = await json(upload(token, conv, cut, "tagliata.jpg"), 201);
    const [row] = await sql<{ data: Buffer }[]>`SELECT data FROM attachments WHERE id = ${a.id}`;
    expect(has(row!.data, "GPSPOS")).toBe(false);
    expect([...row!.data.subarray(-2)]).toEqual([0xff, 0xd9]);
  });

  it("sends files to a person only where the widget turns it on: off by default, absent from the config while off", async () => {
    const created = await admin("POST", "/widgets", { assistantId, name: "Altro", allowedOrigins: [ORIGIN], features: { attachments: true } }, 201);
    expect(created.widget.features).toMatchObject({ attachments: true, attachmentsToPerson: false });
    expect((await json(req("GET", `/v1/widgets/${created.widget.id}/config`))).features).not.toHaveProperty("attachmentsToPerson");
    // The main widget, with attachments on: a person gets no files while it is off.
    expect((await admin("GET", `/widgets/${widgetId}`)).features.attachmentsToPerson).toBe(false);
    const token = await session("person-visitor-hhhhhhhhhhhh");
    const conv = await conversation(token);
    const pic = await json(upload(token, conv, phoneJpeg(), "foto.jpg"), 201);
    await admin("POST", `/conversations/${conv}/assign`, { displayName: "Maria" });
    expect((await json(req("POST", `/v1/conversations/${conv}/messages`, { token, body: { content: "ecco", attachmentIds: [pic.id] } }), 400)).error.code).toBe("files_unavailable");
    await admin("PATCH", `/widgets/${widgetId}`, { features: { attachments: true, attachmentsToPerson: true } }, 200);
    await configured((f) => (f as { attachmentsToPerson?: boolean }).attachmentsToPerson === true);
    await json(req("POST", `/v1/conversations/${conv}/messages`, { token, body: { content: "ecco", attachmentIds: [pic.id] } }), 201);
    await admin("PATCH", `/widgets/${widgetId}`, { features: { attachments: true } }, 200);
  });

  it("takes no files for a person when the widget has attachments off", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { features: { attachments: false } }, 200);
    await configured((f) => !f.attachments && !f.files);
    const token = await session("person-visitor-eeeeeeeeeeee");
    const conv = await conversation(token);
    await admin("POST", `/conversations/${conv}/assign`, { displayName: "Maria" });
    await json(upload(token, conv, phoneJpeg(), "foto.jpg"), 400);
    await json(req("POST", `/v1/conversations/${conv}/messages`, { token, body: { content: "hi", attachmentIds: ["att_01ABCDEFGHJKMNPQRSTVWXYZ00"] } }), 400);
    await admin("PATCH", `/widgets/${widgetId}`, { features: { attachments: true } }, 200);
  });
});
