/**
 * What a visitor's picture says besides the picture (1.0.50): where and when it was taken, the camera, the software, the
 * author, comments. A photo from a phone carries its GPS position in EXIF; a screenshot or a cropped photo may too. The
 * stored copy (what the team and the model see) keeps only what draws the picture: its pixels, colour profile and
 * orientation. Done by walking the file's own structure, without decoding it, so the picture is unchanged.
 *
 * Only what was walked and judged safe is kept. Where the structure cannot be followed (a cut file, a wrong length),
 * everything from there on is left out, as a damaged file's rest could hold anything; what remains is kept when it is
 * still a picture (a cut photo shows its upper part), else the file is refused (ImageRefused "damaged"). So is a picture
 * of more than MAX_IMAGE_PIXELS, which would take more memory to draw than a phone or the model has ("too_large").
 */
import type { Attachment } from "@m-ai-a/protocol";

/** About 50 megapixels: more than any phone camera saves by default (a bomb of a few KB can claim billions). */
export const MAX_IMAGE_PIXELS = 50_000_000;

/** A picture that is not stored: damaged (nothing drawable left), or too large to draw. */
export class ImageRefused extends Error {
  constructor(readonly reason: "damaged" | "too_large") {
    super(reason === "damaged" ? "the image is damaged" : `the image has more than ${MAX_IMAGE_PIXELS / 1_000_000} megapixels`);
  }
}

const damaged = () => new ImageRefused("damaged");
const checkSize = (w: number, h: number) => {
  if (w * h > MAX_IMAGE_PIXELS) throw new ImageRefused("too_large");
};

/** The picture without its metadata (the same array when it had none). Other types are returned as they are. */
export function withoutMetadata(data: Uint8Array, type: Attachment["mediaType"]): Uint8Array {
  switch (type) {
    case "image/jpeg":
      return jpeg(data);
    case "image/png":
      return png(data);
    case "image/webp":
      return webp(data);
    case "image/gif":
      return gif(data);
    default:
      return data;
  }
}

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

// ------------------------------------------------------------------ JPEG
/**
 * Kept: JFIF (APP0 starting "JFIF", not its thumbnail extension JFXX), the ICC colour profile (APP2 "ICC_PROFILE"),
 * Adobe's colour transform (APP14 "Adobe", needed to draw CMYK files) and the segments that code the picture (frame,
 * tables, scans, restart interval), also between the scans of a progressive file. Dropped: EXIF and XMP (APP1),
 * Photoshop/IPTC (APP13), other application segments, comments and unknown markers, bytes outside any segment, and
 * everything after the end of the picture (a second picture with its own EXIF, a phone's video or trailer). The
 * orientation goes back in as a minimal EXIF of one tag, so a photo taken upright still shows upright.
 */
/** Start of frame (SOF0-3, 5-7, 9-11, 13-15): the picture's size and coding. */
const isFrame = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
/** Tables and parameters: DHT, DAC, DQT, DNL, DRI, DHP, EXP. */
const JPEG_TABLES = new Set([0xc4, 0xcc, 0xdb, 0xdc, 0xdd, 0xde, 0xdf]);

/** Pieces a JPEG may be made of: a photo has tens, a progressive one with a large colour profile a few hundred. */
const JPEG_PARTS = 10_000;

function jpeg(b: Uint8Array): Uint8Array {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw damaged();
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let orientation = 0;
  let i = 2;
  let changed = false;
  let frame = false;
  let scans = 0;
  let ended = false;
  while (i < b.length) {
    // Nothing but tiny markers: each piece would cost far more memory than its few bytes.
    if (parts.length > JPEG_PARTS) throw damaged();
    if (b[i] !== 0xff) {
      // Bytes outside any segment (decoders skip them): dropped, up to the next marker.
      changed = true;
      const next = b.indexOf(0xff, i);
      if (next < 0) break;
      i = next;
      continue;
    }
    // Fill bytes before a marker.
    let m = i + 1;
    while (m < b.length && b[m] === 0xff) m++;
    if (m >= b.length) {
      changed = true;
      break;
    }
    const marker = b[m]!;
    const start = i;
    i = m + 1;
    if (marker === 0x00) {
      changed = true;
      continue;
    }
    // Markers without a length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(b.subarray(start, i));
      continue;
    }
    if (marker === 0xd9) {
      parts.push(b.subarray(start, i));
      ended = true;
      if (i < b.length) changed = true;
      break;
    }
    // A segment whose length cannot be read, or runs past the end: the file is cut here.
    const len = i + 2 <= b.length ? (b[i]! << 8) | b[i + 1]! : 0;
    if (len < 2 || i + len > b.length) {
      changed = true;
      break;
    }
    const end = i + len;
    const body = b.subarray(i + 2, end);
    // Start of scan: its header, then the coded data up to the next marker (0xFF followed by neither a stuffed 0x00 nor
    // a restart marker); a progressive file has more segments and scans after it.
    if (marker === 0xda) {
      if (!frame) {
        changed = true;
        break;
      }
      let k = end;
      for (;;) {
        k = b.indexOf(0xff, k);
        if (k < 0) {
          k = b.length;
          break;
        }
        const n = b[k + 1];
        if (n === 0x00 || (n !== undefined && n >= 0xd0 && n <= 0xd7)) k += 2;
        else break;
      }
      parts.push(b.subarray(start, Math.min(k, b.length)));
      scans++;
      i = k;
      continue;
    }
    if (isFrame(marker)) {
      // Precision, height, width.
      if (body.length < 6) {
        changed = true;
        break;
      }
      checkSize((body[3]! << 8) | body[4]!, (body[1]! << 8) | body[2]!);
      frame = true;
    }
    const keep =
      isFrame(marker) ||
      JPEG_TABLES.has(marker) ||
      (marker === 0xe0 && ascii(body, 0, 5) === "JFIF\0") ||
      (marker === 0xe2 && ascii(body, 0, 12) === "ICC_PROFILE\0") ||
      (marker === 0xee && ascii(body, 0, 5) === "Adobe");
    if (keep) parts.push(b.subarray(start, end));
    else {
      changed = true;
      if (marker === 0xe1 && ascii(body, 0, 6) === "Exif\0\0") orientation ||= exifOrientation(body.subarray(6));
    }
    i = end;
  }
  // Nothing that draws a picture before the cut.
  if (!frame || !scans) throw damaged();
  if (!ended) {
    // A cut file still shows what was received: its end goes back on.
    parts.push(Uint8Array.of(0xff, 0xd9));
    changed = true;
  }
  if (!changed) return b;
  // Right after SOI (and JFIF, which must come first when present).
  if (orientation > 1 && orientation <= 8) parts.splice(parts[1] && isJfif(parts[1]) ? 2 : 1, 0, orientationExif(orientation));
  return concat(parts);
}

const isJfif = (seg: Uint8Array) => seg[0] === 0xff && seg[1] === 0xe0;

/** The orientation tag (0x0112) of an EXIF block's first directory, or 0. */
function exifOrientation(t: Uint8Array): number {
  if (t.length < 8) return 0;
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return 0;
  const u16 = (at: number) => (le ? t[at]! | (t[at + 1]! << 8) : (t[at]! << 8) | t[at + 1]!);
  const u32 = (at: number) => (le ? (t[at]! | (t[at + 1]! << 8) | (t[at + 2]! << 16)) + t[at + 3]! * 0x1000000 : t[at]! * 0x1000000 + ((t[at + 1]! << 16) | (t[at + 2]! << 8) | t[at + 3]!));
  const ifd = u32(4);
  if (ifd + 2 > t.length) return 0;
  const n = u16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > t.length) return 0;
    if (u16(e) === 0x0112) return u16(e + 8);
  }
  return 0;
}

/** An APP1 EXIF segment holding the orientation alone (big-endian TIFF, one directory entry). */
function orientationExif(o: number): Uint8Array {
  const tiff = [0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = body.length + 2;
  return new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff, ...body]);
}

// ------------------------------------------------------------------ PNG
/**
 * Kept: the chunks that draw the picture (IHDR, PLTE, IDAT, IEND, transparency, colour, gamma, pixel size, animation).
 * Dropped: everything else, among them eXIf, the text chunks (tEXt, zTXt, iTXt, where XMP and comments live), tIME,
 * content credentials (caBX), private and unknown chunks, and anything after IEND.
 */
const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "bKGD", "pHYs", "hIST", "sPLT", "acTL", "fcTL", "fdAT", "cICP", "mDCV", "cLLI", "mDCv", "cLLi"]);
const PNG_IEND = Uint8Array.of(0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82);

function png(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  let changed = false;
  let header = false;
  let data = false;
  let ended = false;
  while (i < b.length) {
    // A chunk cut short: the file is cut here.
    if (i + 12 > b.length) {
      changed = true;
      break;
    }
    const len = ((b[i]! << 24) >>> 0) + ((b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!);
    const end = i + 12 + len;
    if (end > b.length) {
      changed = true;
      break;
    }
    const type = ascii(b, i + 4, 4);
    if (type === "IHDR") {
      if (header || len < 8) throw damaged();
      checkSize(((b[i + 8]! << 24) >>> 0) + ((b[i + 9]! << 16) | (b[i + 10]! << 8) | b[i + 11]!), ((b[i + 12]! << 24) >>> 0) + ((b[i + 13]! << 16) | (b[i + 14]! << 8) | b[i + 15]!));
      header = true;
    } else if (!header) throw damaged();
    if (type === "IDAT") data = true;
    if (PNG_KEEP.has(type)) parts.push(b.subarray(i, end));
    else changed = true;
    i = end;
    if (type === "IEND") {
      ended = true;
      if (i < b.length) changed = true;
      break;
    }
  }
  if (!header || !data) throw damaged();
  if (!ended) {
    parts.push(PNG_IEND);
    changed = true;
  }
  return changed ? concat(parts) : b;
}

// ------------------------------------------------------------------ WebP
/**
 * Kept: the picture's chunks (VP8, VP8L, VP8X, ALPH, ANIM, ANMF) and the colour profile (ICCP). Dropped: EXIF, XMP,
 * content credentials (C2PA) and any other chunk, their flags in VP8X, and anything after the RIFF's end.
 */
const WEBP_KEEP = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);

const u24 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);

/** The size a WebP chunk's payload says, where it says one: [width, height], or null. */
function webpSize(type: string, p: Uint8Array): [number, number] | null {
  if (type === "VP8X" && p.length >= 10) return [u24(p, 4) + 1, u24(p, 7) + 1];
  if (type === "VP8L" && p.length >= 5 && p[0] === 0x2f) {
    const bits = p[1]! | (p[2]! << 8) | (p[3]! << 16) | (p[4]! << 24);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  if (type === "VP8 " && p.length >= 10 && p[3] === 0x9d && p[4] === 0x01 && p[5] === 0x2a) return [(p[6]! | (p[7]! << 8)) & 0x3fff, (p[8]! | (p[9]! << 8)) & 0x3fff];
  return null;
}

function webp(b: Uint8Array): Uint8Array {
  if (b.length < 12) throw damaged();
  const parts: Uint8Array[] = [];
  let i = 12;
  let changed = false;
  let picture = false;
  const riffEnd = 8 + (u24(b, 4) + b[7]! * 0x1000000);
  const limit = Math.min(b.length, riffEnd);
  // Bytes after the RIFF, or a RIFF longer than the file (cut): its size is written again.
  if (b.length !== riffEnd) changed = true;
  while (i < limit) {
    const type = i + 8 <= limit ? ascii(b, i, 4) : "";
    const size = i + 8 <= limit ? u24(b, i + 4) + b[i + 7]! * 0x1000000 : 0;
    // A chunk cut short: the file is cut here.
    if (!type || i + 8 + size > limit) {
      changed = true;
      break;
    }
    const end = i + 8 + size + (size & 1);
    const payload = b.subarray(i + 8, i + 8 + size);
    const dims = webpSize(type, payload);
    if (dims) checkSize(dims[0], dims[1]);
    if (type === "VP8 " || type === "VP8L" || type === "ANMF") picture = true;
    if (!WEBP_KEEP.has(type)) changed = true;
    else if (type === "VP8X" && size >= 1) {
      const chunk = b.slice(i, Math.min(end, limit));
      // Bit 3: EXIF present, bit 2: XMP present.
      chunk[8] = chunk[8]! & ~0x0c;
      if (chunk[8] !== b[i + 8]) changed = true;
      parts.push(chunk);
    } else parts.push(b.subarray(i, Math.min(end, limit)));
    i = end;
  }
  if (!picture) throw damaged();
  if (!changed) return b;
  const body = concat(parts);
  // A chunk of odd size cut before its padding byte gets it back.
  const pad = body.length & 1 ? [Uint8Array.of(0)] : [];
  const size = body.length + pad.length + 4;
  const head = new Uint8Array([0x52, 0x49, 0x46, 0x46, size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >>> 24) & 0xff, 0x57, 0x45, 0x42, 0x50]);
  return concat([head, body, ...pad]);
}

// ------------------------------------------------------------------ GIF
/**
 * Dropped: comment extensions, application extensions other than the loop count (NETSCAPE2.0, ANIMEXTS1.0, so XMP
 * too), unknown blocks, and anything after the trailer.
 */
function gif(b: Uint8Array): Uint8Array {
  if (b.length < 13) throw damaged();
  checkSize(b[6]! | (b[7]! << 8), b[8]! | (b[9]! << 8));
  let i = 13;
  const flags = b[10]!;
  if (flags & 0x80) i += 3 * (1 << ((flags & 7) + 1));
  if (i > b.length) throw damaged();
  const parts: Uint8Array[] = [b.subarray(0, i)];
  let changed = false;
  let frames = 0;
  let ended = false;
  /** The end of a run of sub-blocks starting at `at`, or -1 when it is cut. */
  const blocks = (at: number): number => {
    while (at < b.length) {
      const n = b[at]!;
      at += 1 + n;
      if (n === 0) return at;
    }
    return -1;
  };
  while (i < b.length) {
    const intro = b[i]!;
    if (intro === 0x3b) {
      parts.push(b.subarray(i, i + 1));
      ended = true;
      if (i + 1 < b.length) changed = true;
      break;
    }
    // Image descriptor, its local colour table, the LZW code size, then the data; an extension; else the file is cut here.
    let end = -1;
    if (intro === 0x2c && i + 10 <= b.length) {
      checkSize(b[i + 5]! | (b[i + 6]! << 8), b[i + 7]! | (b[i + 8]! << 8));
      const f = b[i + 9]!;
      end = blocks(i + 10 + (f & 0x80 ? 3 * (1 << ((f & 7) + 1)) : 0) + 1);
    } else if (intro === 0x21 && i + 2 <= b.length) end = blocks(i + 2);
    if (end < 0) {
      changed = true;
      break;
    }
    const appId = intro === 0x21 && b[i + 1] === 0xff && b[i + 2] === 11 ? ascii(b, i + 3, 11) : "";
    const drop = intro === 0x21 && (b[i + 1] === 0xfe || (b[i + 1] === 0xff && appId !== "NETSCAPE2.0" && appId !== "ANIMEXTS1.0"));
    if (drop) changed = true;
    else parts.push(b.subarray(i, end));
    if (intro === 0x2c) frames++;
    i = end;
  }
  if (!frames) throw damaged();
  if (!ended) {
    parts.push(Uint8Array.of(0x3b));
    changed = true;
  }
  return changed ? concat(parts) : b;
}
