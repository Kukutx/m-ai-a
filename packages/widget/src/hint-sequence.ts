/**
 * The hint beside the chat button as one small state machine, without the DOM: which line shows, when it changes and
 * when it goes. The page's code (launcher-look.ts) draws it and tells it where the pointer and the focus are.
 *
 * One sequence of lines, whoever brings the hint: the rotation that starts by itself, and the pointer or the keyboard
 * focus on the button. Each time the hint comes back it goes on from the line after the last one shown, so the same
 * line never comes back twice in a row. While the pointer or the focus is on the button the lines go on changing; on
 * the hint itself the line stays (it is read and pressed there). Let go, a line gets its full time again; left alone, the
 * hint finishes its line and goes, a second at least after the pointer left.
 *
 * WCAG 2.2.2 (Pause, Stop, Hide), for the lines that change by themselves: they pause while the pointer is on the hint
 * or the focus in it, the close button or Esc hides them, and they stop by themselves after their rounds. Nothing
 * changes by itself when the visitor reduces motion (`moves` false): the hint then shows one line until it goes.
 */

/** The phases of the hint, for tests and the console's preview. */
export type HintPhase = "idle" | "showing" | "paused" | "closed" | "ended";

export interface HintOptions {
  /** How many lines the hint holds (one at least). */
  lines: number;
  /** What starts by itself after `delay`: rounds of lines, one line that stays, or nothing. */
  auto: "rotate" | "once" | "none";
  /** The pointer or the keyboard focus on the button brings the hint. */
  hover: boolean;
  /** Lines change by themselves (two or more, motion allowed). */
  moves: boolean;
  /** Before the first round; each line; between rounds; the rounds at most; the least time after the pointer left (ms). */
  delay: number;
  line: number;
  pause: number;
  rounds: number;
  leave: number;
}

export interface HintView {
  /** Shows line `at`: in a hint that is not there yet, or in place of the line shown. `auto`: started by itself. */
  show(at: number, auto: boolean): void;
  /** The hint goes (with its own way out). */
  hide(): void;
}

export interface HintClock {
  set(fn: () => void, ms: number): unknown;
  clear(id: unknown): void;
  now(): number;
}

export interface HintSequence {
  /** Starts the timed part (the delay, then the rounds or the single line). */
  start(): void;
  /** Where the visitor is: `over` the button or the hint (pointer or keyboard focus), `held` on the hint itself. */
  point(over: boolean, held: boolean): void;
  /** The close button, Esc: the hint goes and nothing starts by itself any more; a new hover still brings it. */
  dismiss(): void;
  /** A line was pressed, or the chat opened: the hint goes and nothing starts by itself any more. */
  end(): void;
  /** The tab is hidden: no timer runs; shown again, each one goes on with the time it had left. */
  freeze(hidden: boolean): void;
  readonly at: number;
  readonly visible: boolean;
  readonly phase: HintPhase;
}

/** A timer that knows its end, so it can be shortened, kept or frozen. */
function slot(clock: HintClock) {
  let id: unknown;
  let end = 0;
  let fn: (() => void) | null = null;
  let left = -1;
  const s = {
    /** What the timer is for: a line's own time, or the linger after the pointer left. */
    kind: "",
    start(f: () => void, ms: number, kind = "") {
      s.stop();
      fn = f;
      s.kind = kind;
      end = clock.now() + ms;
      id = clock.set(() => {
        id = undefined;
        fn = null;
        f();
      }, ms);
    },
    stop() {
      if (id !== undefined) clock.clear(id);
      id = undefined;
      fn = null;
      left = -1;
    },
    get on() {
      return id !== undefined || left >= 0;
    },
    left: () => (id === undefined ? (left >= 0 ? left : -1) : Math.max(0, end - clock.now())),
    freeze() {
      if (id === undefined) return;
      const f = fn!;
      const ms = Math.max(0, end - clock.now());
      clock.clear(id);
      id = undefined;
      fn = f;
      left = ms;
    },
    thaw() {
      if (left < 0 || !fn) return;
      const f = fn;
      const ms = left;
      left = -1;
      s.start(f, ms, s.kind);
    },
  };
  return s;
}

export function hintSequence(o: HintOptions, view: HintView, clock: HintClock): HintSequence {
  const n = Math.max(1, o.lines);
  /** The line on screen, or the last one shown (-1: none yet). */
  let at = -1;
  let visible = false;
  /** The timed part: waiting for its delay, in a round, between rounds, or over. */
  let auto: "wait" | "round" | "pause" | "off" = "off";
  let rounds = 0;
  let inRound = 0;
  let over = false;
  let held = false;
  /** Closed or followed with the pointer on it: a hover brings it back only once the pointer has left. */
  let quiet = false;
  /** The single line started by itself stays until it is closed or followed. */
  let stay = false;
  let closed = false;
  let ended = false;
  let hidden = false;
  const line = slot(clock);
  const timed = slot(clock);

  const put = (by: boolean) => {
    visible = true;
    view.show(at, by);
  };
  const next = () => (at = (at + 1) % n);
  function gone() {
    line.stop();
    stay = false;
    if (visible) {
      visible = false;
      view.hide();
    }
  }
  /** The time of the line on screen, from what is going on now. */
  function pace() {
    if (!visible || held || stay || hidden) return void (hidden || line.stop());
    if (auto == "round" || (over && o.moves)) {
      // Back on the button after the pointer left: the line's own time again, not the linger's.
      if (!line.on || line.kind == "leave") line.start(done, o.line, "line");
      return;
    }
    if (over) return line.stop();
    // Going: it finishes its line, a second at least after the pointer left.
    if (!line.on || line.left() < o.leave) line.start(done, o.leave, "leave");
  }
  /** The line's time is over: the next line, the end of a round, or the hint goes. */
  function done() {
    if (auto == "round") {
      if (inRound < n) {
        next();
        inRound++;
        put(true);
        return pace();
      }
      rounds++;
      inRound = 0;
      auto = rounds < o.rounds ? "pause" : "off";
      if (auto == "pause") timed.start(begin, o.pause);
    }
    if (over && o.moves) {
      next();
      put(false);
      return pace();
    }
    if (over) return pace();
    gone();
  }
  /** The delay or a pause is over: a round starts (on the line after the last one shown), or the single line shows. */
  function begin() {
    // Nothing comes by itself under a pointer resting on the button or with the focus on it (where hover does not bring
    // the hint): what is there stays what a press does. It comes a little after they left.
    if (over && !visible) return void (auto = "wait");
    if (o.auto == "once") {
      auto = "off";
      // Shown on hover meanwhile: that line stays as the single one.
      if (!visible) (at = 0), put(true);
      stay = true;
      return line.stop();
    }
    auto = "round";
    inRound = 1;
    if (!visible) {
      next();
      put(true);
    }
    pace();
  }

  return {
    start() {
      if (o.auto == "none" || auto != "off" || closed || ended) return;
      auto = "wait";
      timed.start(begin, o.delay);
    },
    point(on, h) {
      const was = over;
      over = on || h;
      held = h;
      if (!over) quiet = false;
      if (over && !was && !visible && o.hover && !quiet) {
        next();
        put(false);
      }
      if (!over && auto == "wait" && !timed.on) timed.start(begin, o.leave);
      pace();
    },
    dismiss() {
      closed = true;
      auto = "off";
      timed.stop();
      quiet = over;
      gone();
    },
    end() {
      ended = true;
      auto = "off";
      timed.stop();
      quiet = over;
      gone();
    },
    freeze(h) {
      if (h == hidden) return;
      hidden = h;
      for (const s of [line, timed]) h ? s.freeze() : s.thaw();
    },
    get at() {
      return at;
    },
    get visible() {
      return visible;
    },
    get phase(): HintPhase {
      if (visible) return held ? "paused" : "showing";
      return ended ? "ended" : closed ? "closed" : "idle";
    },
  };
}
