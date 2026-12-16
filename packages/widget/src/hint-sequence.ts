/**
 * The hint beside the chat button as one small state machine, without the DOM: which line shows, when it changes and
 * when it goes. The page's code (launcher-look.ts) draws it and tells it where the pointer and the focus are.
 *
 * One sequence of lines, whoever brings the hint: the rotation that starts by itself, and the pointer or the keyboard
 * focus on the button. Each time the hint comes back it goes on from the line after the last one shown, so the same
 * line never comes back twice in a row. While the pointer or the focus rests on the button, the lines change once
 * through (where the pointer brings the hint), then the last one stays; on the hint itself the line stays (it is read
 * and pressed there). Let go, a line gets its full time again; left alone, the hint finishes its line and goes, a second
 * at least after the pointer left.
 *
 * WCAG 2.2.2 (Pause, Stop, Hide), for the lines that change by themselves: they pause while the pointer is on the hint
 * or the focus in it, the close button or Esc hides them, they stop by themselves after their rounds, and what one
 * hover brings stops after one pass; once the pointer or the focus has come, the rounds by themselves are over (left,
 * the line on screen finishes and the hint goes, no new line starts). Where lines may not change by themselves
 * (`moves` false: one line, or reduced motion, also turned on meanwhile) the hint shows one line: the single hint
 * stays until it is closed or followed, else it goes after its time; each hover brings the next line.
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
  /** The last line shown earlier in the tab (a later page goes on from the next one); absent or -1: none. */
  last?: number;
  /** `once`: the line stays until it is closed or followed (true, absent), or goes after its time (false). */
  stays?: boolean;
}

export interface HintView {
  /**
   * Shows line `at`: in a hint that is not there yet, or in place of the line shown. `auto`: started by itself. False when
   * nothing could be drawn (the chat is open, the button hidden): the hint then counts as not there.
   */
  show(at: number, auto: boolean): boolean;
  /** The timed part has taken over the hint the pointer brought (it counts as shown by itself). */
  started?(): void;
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
  /** Motion reduced meanwhile: no line changes by itself any more; the line on screen finishes and goes. */
  calm(): void;
  readonly at: number;
  readonly visible: boolean;
  readonly phase: HintPhase;
}

/** A timer that knows its end, so it can be shortened, kept or frozen; started while frozen, it keeps its time. */
function slot(clock: HintClock, frozen: () => boolean) {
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
      if (frozen()) return void (left = ms);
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
  let at = Number.isInteger(o.last) && o.last! >= 0 && o.last! < n ? o.last! : -1;
  let visible = false;
  /** The timed part: waiting for its delay, in a round, between rounds, or over. */
  let auto: "wait" | "round" | "pause" | "off" = "off";
  let rounds = 0;
  let inRound = 0;
  let over = false;
  let held = false;
  /** The changes of line one arrival of the pointer or the focus may still bring (one pass, then the last line stays). */
  let budget = 0;
  /** The single line started by itself stays until it is closed or followed. */
  let stay = false;
  let closed = false;
  let ended = false;
  let hidden = false;
  /** Motion reduced meanwhile: no line changes by itself any more. */
  let still = false;
  const line = slot(clock, () => hidden);
  const timed = slot(clock, () => hidden);

  /** The next line, shown; where nothing could be drawn, the line stays the last one shown. */
  function step(by: boolean, to = (at + 1) % n): boolean {
    if (!view.show(to, by)) return false;
    at = to;
    visible = true;
    return true;
  }
  /** Under the resting pointer or focus, a change of line uses one of the arrival's. */
  const moves = () => o.moves && !still && (!over || held || budget > 0);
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
    if (moves() && (auto == "round" || over)) {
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
    // A change under the resting pointer or focus uses one of the arrival's.
    const spend = () => over && (budget = Math.max(0, budget - 1));
    if (auto == "round") {
      if (inRound < n && step(true)) {
        inRound++;
        spend();
        return pace();
      }
      rounds++;
      inRound = 0;
      auto = rounds < o.rounds ? "pause" : "off";
      if (auto == "pause") timed.start(begin, o.pause);
    }
    if (over && moves() && step(false)) return spend(), pace();
    if (over && visible) return pace();
    gone();
  }
  /** The delay or a pause is over: a round starts (on the line after the last one shown), or the single line shows. */
  function begin() {
    // Nothing comes by itself under a pointer resting on the button or with the focus on it (where hover does not bring
    // the hint): what is there stays what a press does. It comes a little after they left.
    if (over && !visible) return void (auto = "wait");
    if (o.auto == "once" || still) {
      auto = "off";
      // Shown on hover meanwhile: that line stays as the single one.
      if (visible) view.started?.();
      else if (!step(true, 0)) return;
      if (o.stays === false) return line.start(done, o.line, "line"), pace();
      stay = true;
      return line.stop();
    }
    // The visitor is on the hint the pointer or the focus brought: it counts as shown, and no round starts.
    if (over && visible) return view.started?.(), (auto = "off"), pace();
    auto = "round";
    inRound = 1;
    if (visible) view.started?.();
    // Where it cannot be drawn now, the round counts as shown: the rounds stay a limit.
    else if (!step(true)) return (inRound = n), done();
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
      // Only a new arrival brings it: closed under the pointer, it comes back once the pointer has left and come again.
      // One arrival changes the line once through at most, then the last one stays (only where it brings the hint), and
      // the rounds by themselves are over: left, the line on screen finishes and the hint goes.
      if (over && !was) {
        budget = o.hover ? n - 1 : 0;
        if (auto == "round" || auto == "pause") (auto = "off"), timed.stop();
        if (!visible && o.hover) step(false);
      }
      if (!over && auto == "wait" && !timed.on) timed.start(begin, o.leave);
      pace();
    },
    dismiss() {
      closed = true;
      auto = "off";
      timed.stop();
      gone();
    },
    end() {
      ended = true;
      auto = "off";
      timed.stop();
      gone();
    },
    freeze(h) {
      if (h == hidden) return;
      hidden = h;
      for (const s of [line, timed]) h ? s.freeze() : s.thaw();
    },
    calm() {
      still = true;
      // A start still to come shows one line; the rounds are over, and the line on screen finishes.
      if (auto == "round" || auto == "pause") (auto = "off"), timed.stop();
      pace();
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
