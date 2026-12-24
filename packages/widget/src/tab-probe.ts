/**
 * Whether another tab of this browser has a conversation open on screen right now (1.0.50): there, asking whether to
 * continue it (theme.resumeConversation "ask") protects nothing, since anyone at this browser sees it in that tab.
 *
 * One BroadcastChannel per widget (same origin only, named with the widget id). A question carries the conversation id
 * and a random request id; an answer must name both. A tab that asks for a person says so with the conversation id (1.0.56),
 * as the server's word may come later to the others; one whose question the server took too (1.0.59), as no stream tells
 * the others. Nothing else is sent. No BroadcastChannel, an error, or no answer
 * within PROBE_MS: false, so the question is asked.
 */

/** How long a probe waits for an answer: short, the panel stays out of sight meanwhile. */
export const PROBE_MS = 150;

/** What the tabs say to each other: a question (`q`) and its answer (`a`), each with the request id (`r`); a person asked for (`p`); a question taken (`n`). */
interface Line {
  q?: string;
  a?: string;
  r?: string;
  p?: string | null;
  n?: string | null;
}

export interface TabProbe {
  /** True when another tab answers within the wait that it has `id` open on screen. */
  shownElsewhere(id: string): Promise<boolean>;
  /** Tells the other tabs that a person is asked for in conversation `id` here. */
  asks(id: string | null): void;
  /** Tells the other tabs that conversation `id` has a new question from here. */
  adds(id: string | null): void;
  close(): void;
}

/**
 * `name`: the channel, one per widget. `showing`: the conversation this tab has open on screen now (its panel open, the
 * conversation shown, not one held behind the question), else null. `asked`: another tab asks for a person in a conversation.
 * `added`: another tab has a new question in the conversation on screen here.
 */
export function tabProbe(name: string, showing: () => string | null, asked?: (id: unknown) => void, added?: () => void): TabProbe {
  let ch: BroadcastChannel | null = null;
  try {
    ch = typeof BroadcastChannel === "function" ? new BroadcastChannel(name) : null;
  } catch {
    // blocked: as without it
  }
  const waiting = new Map<string, () => void>();
  /** Whether it was sent; closed meanwhile: no answer, so the other tab asks. */
  const post = (m: Line) => {
    try {
      ch!.postMessage(m);
      return true;
    } catch {
      return false;
    }
  };
  ch?.addEventListener("message", (e: MessageEvent) => {
    const d = (e.data ?? {}) as Line;
    if (d.p) asked?.(d.p);
    if (d.n && d.n === showing()) added?.();
    if (d.q && d.q === showing()) post({ a: d.q, r: d.r });
    waiting.get(`${d.r}\n${d.a}`)?.();
  });
  return {
    asks: (p) => post({ p }),
    adds: (n) => post({ n }),
    shownElsewhere(id) {
      return new Promise<boolean>((done) => {
        const r = Math.random().toString(36);
        const key = `${r}\n${id}`;
        const end = (shown: boolean) => {
          clearTimeout(timer);
          waiting.delete(key);
          done(shown);
        };
        const timer = setTimeout(() => end(false), PROBE_MS);
        waiting.set(key, () => end(true));
        if (!post({ q: id, r })) end(false);
      });
    },
    close() {
      ch?.close();
    },
  };
}
