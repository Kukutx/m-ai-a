/** The theme written on the consoles' pages: read once in a while, and never a reason for a page to wait. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { value: { name: string } };
type Read = { answer: (name: string) => void; fail: () => void };

/** A database whose reads answer when the test says so. */
function database() {
  const reads: Read[] = [];
  const sql = () =>
    new Promise<Row[]>((resolve, reject) => {
      reads.push({ answer: (name) => resolve([{ value: { name } }]), fail: () => reject(new Error("no connection")) });
    });
  return { reads, sql: sql as never };
}

describe("the theme for the consoles' pages", () => {
  let theme: typeof import("../src/lib/consoleTheme.js");
  beforeEach(async () => {
    vi.resetModules();
    theme = await import("../src/lib/consoleTheme.js");
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is the installation's, read once for the pages of the next ten seconds", async () => {
    const { reads, sql } = database();
    const first = theme.pageTheme(sql);
    const second = theme.pageTheme(sql);
    reads[0]!.answer("institutional");
    expect(await Promise.all([first, second])).toEqual(["institutional", "institutional"]);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(await theme.pageTheme(sql)).toBe("institutional");
    expect(reads).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    void theme.pageTheme(sql);
    expect(reads).toHaveLength(2);
  });

  it("is the one last read when the database takes longer than a page waits, the default before any", async () => {
    const { reads, sql } = database();
    const before = theme.pageTheme(sql);
    await vi.advanceTimersByTimeAsync(theme.THEME_WAIT_MS);
    expect(await before).toBe("m-ai-a");
    reads[0]!.answer("institutional");
    expect(await theme.pageTheme(sql)).toBe("institutional");

    await vi.advanceTimersByTimeAsync(10_000);
    const slow = theme.pageTheme(sql);
    await vi.advanceTimersByTimeAsync(theme.THEME_WAIT_MS);
    expect(await slow).toBe("institutional");
  });

  it("is the one last read when the read fails, and the next page asks again", async () => {
    const { reads, sql } = database();
    const first = theme.pageTheme(sql);
    reads[0]!.answer("institutional");
    await first;
    await vi.advanceTimersByTimeAsync(10_000);
    const failed = theme.pageTheme(sql);
    reads[1]!.fail();
    expect(await failed).toBe("institutional");
    const next = theme.pageTheme(sql);
    expect(reads).toHaveLength(3);
    reads[2]!.answer("m-ai-a");
    expect(await next).toBe("m-ai-a");
  });

  it("is the one just saved while the database does not answer, whatever a read from before the change says", async () => {
    const { reads, sql } = database();
    const old = theme.pageTheme(sql);
    theme.forgetConsoleTheme("institutional");
    const slow = async () => {
      const page = theme.pageTheme(sql);
      await vi.advanceTimersByTimeAsync(theme.THEME_WAIT_MS);
      return page;
    };
    expect(await slow()).toBe("institutional");
    reads[0]!.answer("m-ai-a");
    await old;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await slow()).toBe("institutional");
  });

  it("is the newest answer when every read outlasts its ten seconds", async () => {
    const { reads, sql } = database();
    const slow = async () => {
      const page = theme.pageTheme(sql);
      await vi.advanceTimersByTimeAsync(10_000);
      return page;
    };
    await slow();
    await slow();
    reads[0]!.answer("institutional");
    expect(await slow()).toBe("institutional");
    reads[2]!.answer("m-ai-a");
    reads[1]!.answer("institutional");
    expect(await slow()).toBe("m-ai-a");
  });

  it("leaves no timer behind", async () => {
    const { reads, sql } = database();
    const read = theme.pageTheme(sql);
    reads[0]!.answer("institutional");
    await read;
    expect(vi.getTimerCount()).toBe(0);
  });
});
