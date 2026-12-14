/**
 * What a visitor's picture says besides the picture (1.0.50): where and when it was taken, the camera, the software, the
 * author, comments. A photo from a phone carries its GPS position in EXIF; a screenshot or a cropped photo may too. The
 * stored copy (what the team and the model see) keeps only what draws the picture: its pixels, colour profile and
 * orientation. Done by walking the file's own structure, without decoding it, so the picture is unchanged.
 *
 * A file whose structure cannot be followed is kept as it was (it passed the type check by its first bytes, and a
 * damaged file may still show): stripping is best effort, never a reason to refuse a picture.
 */
import type { Attachment } from "@m-ai-a/protocol";

/** Other types are returned as they are. */
export function withoutMetadata(data: Uint8Array, type: Attachment["mediaType"]): Uint8Array {
  try {
    switch (type) {
      case "image/jpeg":
        return jpeg(data) ?? data;
      case "image/png":
        return png(data) ?? data;
      case "image/webp":
        return webp(data) ?? data;
      case "image/gif":
        return gif(data) ?? data;
      default:
        return data;
    }
  } catch {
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
 * Kept: JFIF (APP0), the ICC colour profile (APP2 "ICC_PROFILE"), Adobe's colour transform (APP14, needed to draw CMYK
 * files) and every segment that is not metadata, also between the scans of a progressive file. Dropped: EXIF and XMP
 * (APP1), Photoshop/IPTC (APP13), other application segments and comments, bytes outside any segment, and everything
 * after the end of the picture (a second picture with its own EXIF, a phone's video or trailer). The orientation goes
 * back in as a minimal EXIF of one tag, so a photo taken upright still shows upright.
 */
function jpeg(b: Uint8Array): Uint8Array | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let orientation = 0;
  let i = 2;
  let changed = false;
  while (i < b.length) {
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
      if (i < b.length) changed = true;
      break;
    }
    if (i + 2 > b.length) return null;
    const len = (b[i]! << 8) | b[i + 1]!;
    if (len < 2 || i + len > b.length) return null;
    const end = i + len;
    // Start of scan: its header, then the coded data up to the next marker (0xFF followed by neither a stuffed 0x00 nor
    // a restart marker); a progressive file has more segments and scans after it.
    if (marker === 0xda) {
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
      parts.push(b.subarray(start, k));
      i = k;
      continue;
    }
    const body = b.subarray(i + 2, end);
    const app = marker >= 0xe0 && marker <= 0xef;
    const keep = !(marker === 0xfe || (app && marker !== 0xe0 && marker !== 0xee && !(marker === 0xe2 && ascii(body, 0, 12) === "ICC_PROFILE\0")));
    if (keep) parts.push(b.subarray(start, end));
    else {
      changed = true;
      if (marker === 0xe1 && ascii(body, 0, 6) === "Exif\0\0") orientation ||= exifOrientation(body.subarray(6));
    }
    i = end;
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
 * Kept: the chunks that draw the picture (critical ones, transparency, colour, gamma, pixel size, animation). Dropped:
 * everything else, among them eXIf, the text chunks (tEXt, zTXt, iTXt, where XMP and comments live), tIME, content
 * credentials (caBX) and private chunks, and anything after IEND.
 */
const PNG_KEEP = new Set(["tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "bKGD", "pHYs", "hIST", "sPLT", "acTL", "fcTL", "fdAT", "cICP", "mDCV", "cLLI", "mDCv", "cLLi"]);

function png(b: Uint8Array): Uint8Array | null {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  let changed = false;
  while (i < b.length) {
    if (i + 12 > b.length) return null;
    const len = ((b[i]! << 24) >>> 0) + ((b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!);
    const end = i + 12 + len;
    if (end > b.length) return null;
    const type = ascii(b, i + 4, 4);
    // Critical chunks (an upper-case first letter) always stay: a decoder that does not know one cannot draw the file.
    if (type.charCodeAt(0) < 0x61 || PNG_KEEP.has(type)) parts.push(b.subarray(i, end));
    else changed = true;
    i = end;
    if (type === "IEND") {
      if (i < b.length) changed = true;
      break;
    }
  }
  return changed ? concat(parts) : b;
}

// ------------------------------------------------------------------ WebP
/**
 * Kept: the picture's chunks (VP8, VP8L, VP8X, ALPH, ANIM, ANMF) and the colour profile (ICCP). Dropped: EXIF, XMP,
 * content credentials (C2PA) and any other chunk, their flags in VP8X, and anything after the RIFF's end.
 */
const WEBP_KEEP = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);

function webp(b: Uint8Array): Uint8Array | null {
  if (b.length < 12) return null;
  const parts: Uint8Array[] = [];
  let i = 12;
  let changed = false;
  const riffEnd = 8 + ((b[4]! | (b[5]! << 8) | (b[6]! << 16)) + b[7]! * 0x1000000);
  const limit = Math.min(b.length, riffEnd);
  if (b.length > riffEnd) changed = true;
  while (i + 8 <= limit) {
    const type = ascii(b, i, 4);
    const size = (b[i + 4]! | (b[i + 5]! << 8) | (b[i + 6]! << 16)) + b[i + 7]! * 0x1000000;
    const end = i + 8 + size + (size & 1);
    if (i + 8 + size > limit) return null;
    if (!WEBP_KEEP.has(type)) changed = true;
    else if (type === "VP8X" && size >= 1) {
      const chunk = b.slice(i, Math.min(end, b.length));
      // Bit 3: EXIF present, bit 2: XMP present.
      chunk[8] = chunk[8]! & ~0x0c;
      if (chunk[8] !== b[i + 8]) changed = true;
      parts.push(chunk);
    } else parts.push(b.subarray(i, Math.min(end, limit)));
    i = end;
  }
  if (!changed) return b;
  const body = concat(parts);
  const size = body.length + 4;
  const head = new Uint8Array([0x52, 0x49, 0x46, 0x46, size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >>> 24) & 0xff, 0x57, 0x45, 0x42, 0x50]);
  return concat([head, body]);
}

// ------------------------------------------------------------------ GIF
/**
 * Dropped: comment extensions, application extensions other than the loop count (NETSCAPE2.0, ANIMEXTS1.0, so XMP
 * too), and anything after the trailer.
 */
function gif(b: Uint8Array): Uint8Array | null {
  if (b.length < 13) return null;
  let i = 13;
  const flags = b[10]!;
  if (flags & 0x80) i += 3 * (1 << ((flags & 7) + 1));
  const parts: Uint8Array[] = [b.subarray(0, i)];
  let changed = false;
  /** The end of a run of sub-blocks starting at `at`. */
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
      if (i + 1 < b.length) changed = true;
      break;
    }
    if (intro === 0x2c) {
      // Image descriptor, its local colour table, the LZW code size, then the data.
      if (i + 10 > b.length) return null;
      const f = b[i + 9]!;
      let at = i + 10 + (f & 0x80 ? 3 * (1 << ((f & 7) + 1)) : 0) + 1;
      at = blocks(at);
      if (at < 0) return null;
      parts.push(b.subarray(i, at));
      i = at;
      continue;
    }
    if (intro !== 0x21 || i + 2 > b.length) return null;
    const label = b[i + 1]!;
    const end = blocks(i + 2);
    if (end < 0) return null;
    const appId = label === 0xff && b[i + 2] === 11 ? ascii(b, i + 3, 11) : "";
    const drop = label === 0xfe || (label === 0xff && appId !== "NETSCAPE2.0" && appId !== "ANIMEXTS1.0");
    if (drop) changed = true;
    else parts.push(b.subarray(i, end));
    i = end;
  }
  return changed ? concat(parts) : b;
}
