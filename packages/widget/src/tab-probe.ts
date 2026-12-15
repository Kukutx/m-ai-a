/**
 * Whether another tab of this browser has a conversation open on screen right now (1.0.50): there, asking whether to
 * continue it (theme.resumeConversation "ask") protects nothing, since anyone at this browser sees it in that tab.
 *
 * One BroadcastChannel per widget (same origin only, named with the widget id). A question carries the conversation id
 * and a random request id; an answer must name both. Nothing else is sent. No BroadcastChannel, an error, or no answer
 * within PROBE_MS: false, so the question is asked.
 */

/** How long a probe waits for an answer: short, the panel stays out of sight meanwhile. */
export const PROBE_MS = 150;

export interface TabProbe {
  /** True when another tab answers within the wait that it has `id` open on screen. */
  shownElsewhere(id: string): Promise<boolean>;
  close(): void;
}

/**
 * `name`: the channel, one per widget. `showing`: the conversation this tab has open on screen now (its panel open, the
 * conversation shown, not one held behind the question), else null.
 */
export function tabProbe(name: string, showing: () => string | null, ms = PROBE_MS): TabProbe {
  let ch: BroadcastChannel | null = null;
  try {
    ch = typeof BroadcastChannel === "function" ? new BroadcastChannel(name) : null;
  } catch {
    ch = null;
  }
  const waiting = new Map<string, () => void>();
  const post = (m: { q?: string; a?: string; r: string }) => {
    try {
      ch?.postMessage(m);
    } catch {
      // closed meanwhile: no answer, so the other tab asks
    }
  };
  ch?.addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { q?: unknown; a?: unknown; r?: unknown } | null;
    if (!d || typeof d.r !== "string") return;
    if (typeof d.q === "string") {
      if (d.q === showing()) post({ a: d.q, r: d.r });
    } else if (typeof d.a === "string") waiting.get(`${d.r}\n${d.a}`)?.();
  });
  return {
    shownElsewhere(id) {
      const c = ch;
      if (!c) return Promise.resolve(false);
      return new Promise<boolean>((done) => {
        const r = Math.random().toString(36).slice(2);
        const key = `${r}\n${id}`;
        const end = (shown: boolean) => {
          clearTimeout(timer);
          waiting.delete(key);
          done(shown);
        };
        const timer = setTimeout(() => end(false), ms);
        waiting.set(key, () => end(true));
        try {
          c.postMessage({ q: id, r });
        } catch {
          end(false);
        }
      });
    },
    close() {
      try {
        ch?.close();
      } catch {
        // already closed
      }
      ch = null;
    },
  };
}
