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

/** `drawn`: whether the view can draw now (not while the chat is open); `started` counts the view's started(). */
function setup(o: Partial<HintOptions> = {}, drawn = () => true) {
  const c = clock();
  /** What the view was told: the line shown ("-" when gone), with "*" when started by itself. */
  const log: string[] = [];
  let on: string | null = null;
  const marks = { started: 0 };
  const seq = hintSequence(
    { ...BASE, ...o },
    {
      show: (at, auto) => drawn() && (log.push(LINES[at]! + (auto ? "*" : "")), (on = LINES[at]!), true),
      hide: () => (log.push("-"), (on = null)),
      started: () => void marks.started++,
    },
    c,
  );
  /** The line on screen at each time. */
  const at = (times: number[]) =>
    times.map((t) => {
      c.to(t);
      return on;
    });
  return { c, seq, log, at, marks, shown: () => on };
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

  it("a hover shows the line after the last one shown and changes once through, then the last stays; on the hint the line stays", () => {
    const { seq, at, c, shown } = setup({ auto: "none" });
    seq.point(true, false);
    expect(shown()).toBe("Ciao");
    expect(seq.phase).toBe("showing");
    expect(at([3999, 4000])).toEqual(["Ciao", "Orari"]);
    seq.point(true, true);
    expect(seq.phase).toBe("paused");
    expect(at([60_000])).toEqual(["Orari"]);
    // Let go, still on the button: the line gets its full time again, and the pass ends on its last line.
    seq.point(true, false);
    expect(at([63_999, 64_000])).toEqual(["Orari", "Tari"]);
    // Under a pointer that rests on: nothing changes any more (WCAG 2.2.2).
    expect(at([68_000, 3_600_000])).toEqual(["Tari", "Tari"]);
    // Left: it goes a second later; a new hover goes on from there, once through again.
    seq.point(false, false);
    expect(at([3_600_999, 3_601_000])).toEqual(["Tari", null]);
    seq.point(true, false);
    expect(shown()).toBe("Ciao");
    expect(at([3_605_000, 3_609_000, 7_200_000])).toEqual(["Orari", "Tari", "Tari"]);
    void c;
  });

  it("left just before its line's end, it stays a second at least", () => {
    const { seq, at, c } = setup({ auto: "none" });
    seq.point(true, false);
    c.to(3800);
    seq.point(false, false);
    expect(at([4799, 4800])).toEqual(["Ciao", null]);
  });

  it("the delay ending while the hint shows on hover: it counts as shown, no round starts; left, its line finishes and it goes", () => {
    const { seq, at, c, log, marks } = setup();
    seq.start();
    c.to(1000);
    seq.point(true, false);
    expect(at([1000, 2000, 5000])).toEqual(["Ciao", "Ciao", "Orari"]);
    expect(marks.started).toBe(1);
    seq.point(false, false);
    // The line on screen gets the rest of its time, then the hint goes; no new line, no round later.
    expect(at([8999, 9000, 60_000])).toEqual(["Orari", null, null]);
    expect(log).toEqual(["Ciao", "Orari", "-"]);
    expect(c.count).toBe(0);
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

describe("the hint's sequence: limits and what is really on screen (review of 1.0.52)", () => {
  /** How many times the line changed (or came) in the log. */
  const changes = (log: string[]) => log.filter((l) => l != "-").length;

  it("hover off: a round that ends under a resting pointer or focus carries nothing on; let go, the rounds go on to their end", () => {
    const { seq, c, log, shown } = setup({ hover: false });
    seq.start();
    c.to(3000);
    expect(shown()).toBe("Ciao");
    seq.point(true, false);
    c.to(3_600_000);
    // An hour later the line the pointer found is still the only one.
    expect(log).toEqual(["Ciao*"]);
    expect(c.count).toBe(0);
    seq.point(false, false);
    c.to(7_200_000);
    expect(shown()).toBeNull();
    // Three rounds of three lines at most, whatever the pointer did.
    expect(changes(log)).toBeLessThanOrEqual(9);
    expect(c.count).toBe(0);
  });

  it("hover on: the pointer arriving in a round ends the rounds; once through under it, then its last line holds; left, it goes", () => {
    const { seq, c, log, shown, at } = setup();
    seq.start();
    c.to(3000);
    seq.point(true, false);
    // The line it found, then the two others; after the pass nothing changes, no timer runs.
    expect(at([6000, 10_000])).toEqual(["Orari", "Tari"]);
    expect(c.count).toBe(0);
    expect(at([12_000, 20_000, 30_000, 40_000])).toEqual(["Tari", "Tari", "Tari", "Tari"]);
    seq.point(false, false);
    // Left: the line on screen gets its second, the hint goes, and no new line or round starts.
    expect(at([40_999, 41_000, 3_600_000])).toEqual(["Tari", null, null]);
    expect(log).toEqual(["Ciao*", "Orari", "Tari", "-"]);
    expect(shown()).toBeNull();
    expect(c.count).toBe(0);
  });

  it("left in the middle of its pass: the line on screen finishes and the hint goes, no new line starts", () => {
    const { seq, at, log, c } = setup();
    seq.start();
    c.to(3000);
    seq.point(true, false);
    c.to(7000);
    seq.point(false, false);
    // Orari came at 6 s and keeps the rest of its time (to 10 s); then the hint goes.
    expect(at([9999, 10_000, 600_000])).toEqual(["Orari", null, null]);
    expect(log).toEqual(["Ciao*", "Orari", "-"]);
  });

  it("hover off: the pointer on the button in a round holds the line and ends the rounds; left, it goes a second later", () => {
    const { seq, at, log, c } = setup({ hover: false });
    seq.start();
    c.to(3000);
    seq.point(true, false);
    expect(at([6000, 30_000, 33_000])).toEqual(["Ciao", "Ciao", "Ciao"]);
    expect(c.count).toBe(0);
    seq.point(false, false);
    expect(at([33_999, 34_000, 600_000])).toEqual(["Ciao", null, null]);
    expect(log).toEqual(["Ciao*", "-"]);
  });

  it("motion reduced meanwhile: the round's line on screen finishes and goes, nothing more by itself; a start to come shows one line", () => {
    const one = setup();
    one.seq.start();
    one.c.to(3000);
    one.seq.calm();
    expect(one.at([5999, 6000, 600_000])).toEqual(["Ciao", null, null]);
    expect(one.log).toEqual(["Ciao*", "-"]);
    // Calmed before its delay: one line for its time, then gone; a hover then brings the next line without changing it.
    const two = setup({ stays: false });
    two.seq.start();
    two.seq.calm();
    expect(two.at([2000, 5999, 6000, 600_000])).toEqual(["Ciao", "Ciao", null, null]);
    two.seq.point(true, false);
    expect(two.at([600_000, 660_000])).toEqual(["Orari", "Orari"]);
    two.seq.point(false, false);
    expect(two.at([661_000])).toEqual([null]);
    expect(two.log).toEqual(["Ciao*", "-", "Orari", "-"]);
  });

  it("nothing drawn (the chat open): not counted as shown, no timer runs, nothing comes once the chat closed under the pointer", () => {
    let open = true;
    const { seq, c, log, shown } = setup({ auto: "none" }, () => !open);
    seq.point(true, false);
    expect(seq.visible).toBe(false);
    expect(seq.at).toBe(-1);
    expect(c.count).toBe(0);
    c.to(12_000);
    open = false;
    c.to(60_000);
    expect(shown()).toBeNull();
    expect(log).toEqual([]);
    // A new arrival brings the first line.
    seq.point(false, false);
    seq.point(true, false);
    expect(shown()).toBe("Ciao");
  });

  it("a round that cannot be drawn counts as a round: the next one comes, and the rounds stay a limit", () => {
    let can = false;
    const { seq, c, log } = setup({}, () => can);
    seq.start();
    // The first round falls while nothing can be drawn; the second comes after its pause.
    c.to(5000);
    can = true;
    c.to(1_000_000);
    expect(log.slice(0, 3)).toEqual(["Ciao*", "Orari*", "Tari*"]);
    expect(log.filter((l) => l != "-")).toHaveLength(6);
    expect(c.count).toBe(0);
  });

  it("started in a hidden tab: the delay waits for the tab to be seen", () => {
    const { seq, c, at } = setup();
    seq.freeze(true);
    seq.start();
    expect(c.count).toBe(0);
    c.to(600_000);
    expect(at([600_000])).toEqual([null]);
    seq.freeze(false);
    expect(at([601_999, 602_000])).toEqual([null, "Ciao"]);
  });

  it("goes on from the line after the one a page before showed", () => {
    const { seq, shown } = setup({ auto: "none", last: 1 });
    seq.point(true, false);
    expect(shown()).toBe("Tari");
    // A number out of range or not whole counts as none.
    for (const last of [3, -2, 1.5, Number.NaN]) {
      const other = setup({ auto: "none", last });
      other.seq.point(true, false);
      expect(other.shown(), String(last)).toBe("Ciao");
    }
  });

  it("the single line brought by a hover before its delay ends counts as shown by itself; nothing comes by itself after it", () => {
    const { seq, c, marks, shown, log } = setup({ auto: "once", lines: 1, moves: false });
    seq.start();
    c.to(1000);
    seq.point(true, false);
    expect(marks.started).toBe(1);
    c.to(2000);
    expect(marks.started).toBe(1);
    seq.point(false, false);
    c.to(60_000);
    expect(shown()).toBeNull();
    expect(log).toEqual(["Ciao", "-"]);
  });

  it("a hover during the first delay ends it: left, the hint goes and no round starts by itself, also late in the delay", () => {
    // Arrives at 3 s, leaves at 4 s: its line finishes (to 7 s), then nothing when the 8 s delay would have ended, nor later.
    const one = setup({ delay: 8000 });
    one.seq.start();
    one.c.to(3000);
    one.seq.point(true, false);
    one.c.to(4000);
    one.seq.point(false, false);
    expect(one.at([6999, 7000, 8000, 60_000])).toEqual(["Ciao", null, null, null]);
    expect(one.log).toEqual(["Ciao", "-"]);
    expect(one.marks.started).toBe(1);
    expect(one.c.count).toBe(0);
    // Arrives at 7 s, leaves at 7.5 s: the round does not take over the leaving hint at 8 s.
    const two = setup({ delay: 8000 });
    two.seq.start();
    two.c.to(7000);
    two.seq.point(true, false);
    two.c.to(7500);
    two.seq.point(false, false);
    expect(two.at([8000, 10_999, 11_000, 60_000])).toEqual(["Ciao", "Ciao", null, null]);
    expect(two.log).toEqual(["Ciao", "-"]);
    // Hover off: the pointer brings nothing, so the delay waits for it to leave, then the hint comes (as documented).
    const off = setup({ delay: 8000, hover: false });
    off.seq.start();
    off.c.to(7000);
    off.seq.point(true, false);
    off.c.to(9000);
    expect(off.log).toEqual([]);
    off.seq.point(false, false);
    expect(off.at([9999, 10_000])).toEqual([null, "Ciao"]);
  });
});
