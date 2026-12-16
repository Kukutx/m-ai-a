import { describe, expect, it } from "vitest";
import { hintSequence, type HintOptions } from "../src/hint-sequence.js";

/** A clock of our own: timers run only when the test moves the time. */
function clock() {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    set: (fn: () => void, ms: number) => (timers.set(++id, { at: now + ms, fn }), id),
    clear: (i: unknown) => void timers.delete(i as number),
    now: () => now,
    /** Moves the time to `t` ms, running each timer due on the way, in order. */
    to(t: number) {
      for (;;) {
        const due = [...timers.entries()].filter(([, x]) => x.at <= t).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = t;
    },
    get count() {
      return timers.size;
    },
  };
}

const LINES = ["Ciao", "Orari", "Tari"];
const BASE: HintOptions = { lines: 3, auto: "rotate", hover: true, moves: true, delay: 2000, line: 4000, pause: 8000, rounds: 3, leave: 1000 };

function setup(o: Partial<HintOptions> = {}) {
  const c = clock();
  /** What the view was told: the line shown ("-" when gone), with "*" when started by itself. */
  const log: string[] = [];
  let on: string | null = null;
  const seq = hintSequence(
    { ...BASE, ...o },
    {
      show: (at, auto) => (log.push(LINES[at]! + (auto ? "*" : "")), (on = LINES[at]!)),
      hide: () => (log.push("-"), (on = null)),
    },
    c,
  );
  /** The line on screen at each time. */
  const at = (times: number[]) =>
    times.map((t) => {
      c.to(t);
      return on;
    });
  return { c, seq, log, at, shown: () => on };
}

describe("the hint's sequence (no DOM)", () => {
  it("rounds by themselves: after the delay each line for its time, a pause, three rounds, then nothing", () => {
    const { seq, at, log } = setup();
    seq.start();
    expect(seq.phase).toBe("idle");
    expect(at([1999, 2000, 5999, 6000, 10_000, 14_000])).toEqual([null, "Ciao", "Ciao", "Orari", "Tari", null]);
    expect(at([21_999, 22_000, 34_000, 42_000, 54_000, 62_000, 600_000])).toEqual([null, "Ciao", null, "Ciao", null, null, null]);
    expect(log.filter((l) => l == "-")).toHaveLength(3);
    expect(log.every((l) => l == "-" || l.endsWith("*"))).toBe(true);
  });

  it("a hover shows the line after the last one shown and goes on changing; on the hint the line stays", () => {
    const { seq, at, c, shown } = setup({ auto: "none" });
    seq.point(true, false);
    expect(shown()).toBe("Ciao");
    expect(seq.phase).toBe("showing");
    expect(at([4000, 8000])).toEqual(["Orari", "Tari"]);
    seq.point(true, true);
    expect(seq.phase).toBe("paused");
    expect(at([60_000])).toEqual(["Tari"]);
    // Let go, still on the button: the line gets its full time again.
    seq.point(true, false);
    expect(at([63_999, 64_000])).toEqual(["Tari", "Ciao"]);
    // Left: it finishes its line, then goes; a new hover goes on from there.
    c.to(65_000);
    seq.point(false, false);
    expect(at([67_999, 68_000])).toEqual(["Ciao", null]);
    seq.point(true, false);
    expect(shown()).toBe("Orari");
  });

  it("left just before its line's end, it stays a second at least", () => {
    const { seq, at, c } = setup({ auto: "none" });
    seq.point(true, false);
    c.to(3800);
    seq.point(false, false);
    expect(at([4799, 4800])).toEqual(["Ciao", null]);
  });

  it("a round that starts while the hint shows on hover takes it over: it goes on after the pointer left", () => {
    const { seq, at, c } = setup();
    seq.start();
    c.to(1000);
    seq.point(true, false);
    expect(at([1000, 5000])).toEqual(["Ciao", "Orari"]);
    seq.point(false, false);
    // The round counts the line on screen at its start (Ciao, from 2 s): Orari, Tari, then the pause.
    expect(at([8999, 9000, 13_000])).toEqual(["Orari", "Tari", null]);
    expect(at([21_000])).toEqual(["Ciao"]);
  });

  it("the close button: gone, no round any more; a hover with the pointer still there waits until it has left", () => {
    const { seq, at, c, shown } = setup();
    seq.start();
    c.to(6000);
    seq.point(true, true);
    seq.dismiss();
    expect(shown()).toBeNull();
    expect(seq.phase).toBe("closed");
    // The pointer stays where the hint was: nothing comes back under it.
    seq.point(true, false);
    expect(at([60_000])).toEqual([null]);
    seq.point(false, false);
    seq.point(true, false);
    expect(shown()).toBe("Tari");
    seq.point(false, false);
    c.to(200_000);
    expect(c.count).toBe(0);
  });

  it("a press or the chat: gone, nothing by itself any more, no timer left", () => {
    const { seq, c, shown } = setup();
    seq.start();
    c.to(2000);
    seq.end();
    expect(shown()).toBeNull();
    expect(seq.phase).toBe("ended");
    expect(c.count).toBe(0);
    seq.start();
    expect(c.count).toBe(0);
  });

  it("once: the line shows after the delay and stays, also when a pointer passes; a hover before keeps its line", () => {
    const { seq, at, shown, c } = setup({ auto: "once", lines: 1, moves: false });
    seq.start();
    expect(at([1999, 2000, 100_000])).toEqual([null, "Ciao", "Ciao"]);
    seq.point(true, false);
    seq.point(false, false);
    expect(at([200_000])).toEqual(["Ciao"]);
    expect(c.count).toBe(0);
    const s2 = setup({ auto: "once", moves: false, delay: 5000 });
    s2.seq.start();
    s2.c.to(1000);
    s2.seq.point(true, false);
    s2.seq.point(false, false);
    s2.c.to(1500);
    s2.seq.point(true, false);
    expect(s2.shown()).toBe("Ciao");
    s2.seq.point(false, false);
    expect(s2.at([1999, 2000])).toEqual(["Ciao", "Ciao"]);
    expect(shown()).toBe("Ciao");
  });

  it("without motion: no line changes by itself, each hover shows the next", () => {
    const { seq, at, shown } = setup({ auto: "none", moves: false });
    seq.point(true, false);
    expect(at([60_000])).toEqual(["Ciao"]);
    seq.point(false, false);
    expect(at([60_999, 61_000])).toEqual(["Ciao", null]);
    seq.point(true, false);
    expect(shown()).toBe("Orari");
  });

  it("without hover: the pointer brings nothing, but holds a line on screen", () => {
    const { seq, at, c, shown } = setup({ hover: false });
    seq.point(true, false);
    expect(shown()).toBeNull();
    seq.point(false, false);
    seq.start();
    c.to(2000);
    seq.point(true, true);
    expect(at([30_000])).toEqual(["Ciao"]);
  });

  it("without hover, nothing comes by itself under a resting pointer: the round starts a second after it left", () => {
    const { seq, at, c, shown } = setup({ hover: false });
    seq.start();
    c.to(1000);
    seq.point(true, false);
    expect(at([2000, 30_000])).toEqual([null, null]);
    seq.point(false, false);
    expect(at([30_999, 31_000, 35_000])).toEqual([null, "Ciao", "Orari"]);
    // Back on the button before that second: it waits again.
    const s2 = setup({ hover: false, auto: "once", lines: 1, moves: false });
    s2.seq.start();
    s2.seq.point(true, false);
    s2.c.to(5000);
    s2.seq.point(false, false);
    s2.c.to(5500);
    s2.seq.point(true, false);
    expect(s2.at([60_000])).toEqual([null]);
    s2.seq.point(false, false);
    expect(s2.at([60_999, 61_000])).toEqual([null, "Ciao"]);
    expect(shown()).toBe("Orari");
  });

  it("frozen while the tab is hidden: the timers keep the time they had left", () => {
    const { seq, at, c } = setup();
    seq.start();
    c.to(3000);
    seq.freeze(true);
    expect(c.count).toBe(0);
    c.to(500_000);
    seq.freeze(false);
    expect(at([502_999, 503_000])).toEqual(["Ciao", "Orari"]);
  });
});
