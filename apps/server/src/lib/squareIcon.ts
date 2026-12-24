/**
 * A logo as an app's icon (the console on a phone's Home screen, 1.0.60): a square of `size` pixels, white, with the
 * picture whole in its middle. A phone cuts an icon to its own shape, stretches one that is not square and shows the
 * transparent parts black, so a logo cannot be given as it is. PNG only, read and written here with zlib: the server has
 * no picture library, and this is the one picture it draws. Null for anything else, or a PNG it does not read
 * (interlaced, over MAX_PIXELS): the caller has another way.
 */
import { crc32, deflateSync, inflateSync } from "node:zlib";

/** A logo of 2000 x 2000: as pixels 16 MB for a moment. */
const MAX_PIXELS = 4_000_000;
/** The part of the side a picture takes at most. */
const PART = 0.84;
/** Of an icon the phone may cut to a circle (`maskable`): the picture stays whole within 80 % of the side, whatever the cut. */
const SAFE_CIRCLE = 0.8;

interface Pixels {
  width: number;
  height: number;
  /** Red, green, blue and alpha of each pixel, 0-255. */
  rgba: Uint8Array;
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** The pixels of a PNG, as its specification says (chunks, the five filters, five kinds of colour); null when not read. */
export function readPng(b: Buffer): Pixels | null {
  let head: { width: number; height: number; depth: number; kind: number } | null = null;
  let palette: Buffer | null = null;
  let clear: Buffer | null = null;
  const data: Buffer[] = [];
  for (let at = 8; at + 12 <= b.length; ) {
    const length = b.readUInt32BE(at);
    const name = b.toString("latin1", at + 4, at + 8);
    const chunk = b.subarray(at + 8, at + 8 + length);
    if (name === "IHDR") {
      if (chunk.length < 13 || chunk[12] !== 0) return null;
      head = { width: chunk.readUInt32BE(0), height: chunk.readUInt32BE(4), depth: chunk[8]!, kind: chunk[9]! };
    } else if (name === "PLTE") palette = chunk;
    else if (name === "tRNS") clear = chunk;
    else if (name === "IDAT") data.push(chunk);
    at += 12 + length;
  }
  const channels = CHANNELS[head?.kind ?? -1];
  if (!head || !channels || !data.length || ![1, 2, 4, 8, 16].includes(head.depth) || (head.kind === 3 && !palette)) return null;
  const { width, height, depth, kind } = head;
  if (!width || !height || width * height > MAX_PIXELS) return null;
  const line = Math.ceil((width * channels * depth) / 8);
  const step = Math.max(1, (channels * depth) / 8);
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(data), { maxOutputLength: (line + 1) * height + 1024 });
  } catch {
    return null;
  }
  if (raw.length < (line + 1) * height) return null;

  // The one colour that is clear, in a picture without an alpha of its own.
  const clearColour = clear && (kind === 0 || kind === 2) && clear.length >= channels * 2 ? Array.from({ length: channels }, (_, i) => clear!.readUInt16BE(2 * i)) : null;
  const rgba = new Uint8Array(width * height * 4);
  let above = new Uint8Array(line);
  for (let y = 0; y < height; y++) {
    const from = y * (line + 1);
    const filter = raw[from]!;
    const now = new Uint8Array(raw.subarray(from + 1, from + 1 + line));
    for (let i = 0; filter && i < line; i++) {
      const left = i >= step ? now[i - step]! : 0;
      const up = above[i]!;
      const corner = i >= step ? above[i - step]! : 0;
      if (filter === 1) now[i]! += left;
      else if (filter === 2) now[i]! += up;
      else if (filter === 3) now[i]! += (left + up) >> 1;
      else if (filter === 4) {
        const [a, c, d] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
        now[i]! += a <= c && a <= d ? left : c <= d ? up : corner;
      } else return null;
    }
    above = now;
    // A sample as it is written, for the palette and the one colour that is clear; and as 0-255 to draw.
    const sample = (i: number) => (depth === 8 ? now[i]! : depth === 16 ? (now[2 * i]! << 8) | now[2 * i + 1]! : (now[(i * depth) >> 3]! >> (8 - depth - ((i * depth) & 7))) & ((1 << depth) - 1));
    const shade = (v: number) => (depth === 16 ? v >> 8 : kind === 3 ? v : (v * 255) / ((1 << depth) - 1));
    for (let x = 0; x < width; x++) {
      const to = (y * width + x) * 4;
      const at = x * channels;
      const first = sample(at);
      if (kind === 3) {
        if (first * 3 + 2 >= palette!.length) return null;
        for (let c = 0; c < 3; c++) rgba[to + c] = palette![first * 3 + c]!;
        rgba[to + 3] = clear?.[first] ?? 255;
        continue;
      }
      const grey = channels < 3;
      let isClear = clearColour !== null;
      for (let c = 0; c < 3; c++) {
        const v = grey ? first : sample(at + c);
        rgba[to + c] = shade(v);
        if (isClear && clearColour![grey ? 0 : c] !== v) isClear = false;
      }
      rgba[to + 3] = kind === 4 || kind === 6 ? shade(sample(at + channels - 1)) : isClear ? 0 : 255;
    }
  }
  return { width, height, rgba };
}

/** For each of `to` pixels, the pixels of `from` it is made of and how much of each (a triangle filter, wider when it shrinks). */
function shares(from: number, to: number): { first: number; weights: number[] }[] {
  const ratio = from / to;
  const reach = Math.max(1, ratio);
  return Array.from({ length: to }, (_, i) => {
    const centre = (i + 0.5) * ratio;
    const first = Math.max(0, Math.floor(centre - reach));
    const last = Math.min(from - 1, Math.ceil(centre + reach));
    const weights = Array.from({ length: last - first + 1 }, (_, k) => Math.max(0, 1 - Math.abs(first + k + 0.5 - centre) / reach));
    const sum = weights.reduce((a, w) => a + w, 0);
    return { first, weights: weights.map((w) => w / sum) };
  });
}

/** The picture `width` x `height`, on white: three numbers a pixel. */
function drawn(p: Pixels, width: number, height: number): Float32Array {
  const across = shares(p.width, width);
  const down = shares(p.height, height);
  // Each line narrowed first, on white (a transparent pixel's own colour does not show).
  const lines = new Float32Array(width * p.height * 3);
  for (let y = 0; y < p.height; y++)
    for (let x = 0; x < width; x++) {
      const { first, weights } = across[x]!;
      for (const [k, w] of weights.entries()) {
        const at = (y * p.width + first + k) * 4;
        const alpha = p.rgba[at + 3]! / 255;
        for (let c = 0; c < 3; c++) lines[(y * width + x) * 3 + c]! += w * (p.rgba[at + c]! * alpha + 255 * (1 - alpha));
      }
    }
  const out = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (const [k, w] of down[y]!.weights.entries()) {
      const at = (down[y]!.first + k) * width * 3;
      for (let i = 0; i < width * 3; i++) out[y * width * 3 + i]! += w * lines[at + i]!;
    }
  return out;
}

const chunk = (name: string, data: Buffer): Buffer => {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(name, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

/** `png` in the middle of a white square of `size` pixels, as a PNG; null when it is not one read here. */
export function squareIcon(png: Buffer, size: number, maskable = false): Buffer | null {
  if (png.toString("latin1", 1, 4) !== "PNG") return null;
  const p = readPng(png);
  if (!p) return null;
  const scale = maskable ? (size * SAFE_CIRCLE) / Math.hypot(p.width, p.height) : (size * PART) / Math.max(p.width, p.height);
  const [width, height] = [Math.max(1, Math.round(p.width * scale)), Math.max(1, Math.round(p.height * scale))];
  const picture = drawn(p, width, height);
  const [left, top] = [(size - width) >> 1, (size - height) >> 1];
  const rows = Buffer.alloc((size * 3 + 1) * size, 255);
  for (let y = 0; y < size; y++) rows[y * (size * 3 + 1)] = 0;
  for (let y = 0; y < height; y++)
    for (let i = 0; i < width * 3; i++) rows[(top + y) * (size * 3 + 1) + 1 + left * 3 + i] = Math.round(picture[y * width * 3 + i]!);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
