/** `ulid()`: monotonic within a process (the ULID spec's monotonic mode), an explicit time kept as given; `randomUlid()` outside it. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { newId, randomUlid, ulid } from "../src/lib/ids.js";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const timeOf = (id: string) => [...id.slice(0, 10)].reduce((t, ch) => t * 32 + ALPHABET.indexOf(ch), 0);
const strictlyIncreasing = (ids: string[]) => ids.every((id, i) => i === 0 || ids[i - 1]! < id);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ulid", () => {
  it("makes 1,000 ids in a tight loop that sort in the order they were made", () => {
    const ids = Array.from({ length: 1000 }, () => ulid());
    expect(ids.every((id) => /^[0-9A-HJKMNP-TV-Z]{26}$/.test(id))).toBe(true);
    expect(strictlyIncreasing(ids)).toBe(true);
    expect(new Set(ids).size).toBe(1000);
  });

  it("keeps 1,000 ids of one millisecond in order by adding one to the random part", () => {
    const ms = Date.now() + 5;
    vi.spyOn(Date, "now").mockReturnValue(ms);
    const ids = Array.from({ length: 1000 }, () => newId("aud"));
    expect(strictlyIncreasing(ids)).toBe(true);
    expect(ids.every((id) => timeOf(id.slice(4)) === ms)).toBe(true);
    // Each id is the previous one plus one in its last digit (with carries), not 80 fresh bits.
    const last = (id: string) => ALPHABET.indexOf(id.at(-1)!);
    expect(last(ids[1]!)).toBe((last(ids[0]!) + 1) % 32);
  });

  it("keeps the order when the clock steps back", () => {
    const ms = Date.now() + 10;
    const clock = vi.spyOn(Date, "now").mockReturnValue(ms);
    const before = ulid();
    clock.mockReturnValue(ms - 3);
    const after = ulid();
    expect(after > before).toBe(true);
    expect(timeOf(after)).toBe(ms);
  });

  it("keeps an explicit older time and leaves the sequence alone", () => {
    const a = ulid();
    const old = Date.UTC(2024, 0, 2, 3, 4, 5);
    const historical = ulid(old);
    expect(timeOf(historical)).toBe(old);
    expect(historical < a).toBe(true);
    expect(ulid() > a).toBe(true);
  });

  it("never lets an explicit future time pull later ids forward", () => {
    const ms = Date.now() + 20;
    vi.spyOn(Date, "now").mockReturnValue(ms);
    const future = ulid(ms + 3_600_000);
    expect(timeOf(future)).toBe(ms + 3_600_000);
    expect(timeOf(ulid())).toBe(ms);
  });

  it("joins the sequence when an explicit time is the last id's millisecond", () => {
    const ms = Date.now() + 30;
    vi.spyOn(Date, "now").mockReturnValue(ms);
    const a = ulid();
    const b = ulid(ms);
    const c = ulid();
    expect(a < b && b < c).toBe(true);
    expect([a, b, c].map(timeOf)).toEqual([ms, ms, ms]);
  });
});

describe("randomUlid", () => {
  it("keeps the time and takes nothing from the sequence", () => {
    const ms = Date.now() + 60;
    vi.spyOn(Date, "now").mockReturnValue(ms);
    const before = ulid();
    const outside = [randomUlid(), randomUlid()];
    const after = ulid();
    expect(outside.map(timeOf)).toEqual([ms, ms]);
    expect(outside[0]).not.toBe(outside[1]);
    // The next id of the sequence is the one before plus one, as if nothing had been drawn in between.
    const last = (id: string) => ALPHABET.indexOf(id.at(-1)!);
    expect(last(after)).toBe((last(before) + 1) % 32);
    expect(after > before).toBe(true);
  });
});

describe("ulid at the top of the random range", () => {
  it("borrows the next millisecond instead of wrapping around", async () => {
    vi.resetModules();
    vi.doMock("node:crypto", async (orig) => ({ ...(await orig<typeof import("node:crypto")>()), randomBytes: () => Buffer.alloc(16, 0xff) }));
    try {
      const { ulid: fresh } = await import("../src/lib/ids.js");
      const ms = Date.now() + 40;
      vi.spyOn(Date, "now").mockReturnValue(ms);
      const a = fresh();
      expect(a.slice(10)).toBe("Z".repeat(16));
      const b = fresh();
      expect(b > a).toBe(true);
      expect(timeOf(b)).toBe(ms + 1);
    } finally {
      vi.doUnmock("node:crypto");
      vi.resetModules();
    }
  });
});
