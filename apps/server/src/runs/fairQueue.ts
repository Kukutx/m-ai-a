/**
 * Places to write answers in this process, shared between organisations (tenants), so one organisation's burst never
 * starves another's questions. In process only: with a second server instance each one shares its own places this way
 * (a queue in the database is not needed before then).
 *
 * - FairSlots: the answers written at once (MAX_CONCURRENT_RUNS). A free place goes to the organisation that holds the
 *   fewest places now; between equals, to the question that has waited longest. A question of an organisation with no
 *   answer in progress therefore waits for one place to free up at most, however many another one has queued.
 * - TenantShares: the places one organisation may hold at once, writing or waiting (MAX_CONCURRENT_RUNS plus half of
 *   RUN_QUEUE_MAX), while another organisation holds some too, so a burst cannot fill the whole queue and leave the
 *   others refused as busy. Alone, an organisation takes every place, as one queue does; RUN_QUEUE_MAX_PER_TENANT makes
 *   the share a cap that holds alone too.
 */

interface Waiter {
  readonly tenantId: string;
  /** Arrival order, across organisations. */
  readonly seq: number;
  readonly go: () => void;
}

export class FairSlots {
  private running = 0;
  private readonly runningBy = new Map<string, number>();
  /** Questions waiting, per organisation in arrival order; an organisation is here only while it has some. */
  private readonly queues = new Map<string, Waiter[]>();
  private waitingCount = 0;
  private seq = 0;

  /** `max`: answers written at once; unset = no limit. */
  constructor(private readonly max: number = Infinity) {}

  /** Questions waiting for a place. */
  get waiting(): number {
    return this.waitingCount;
  }

  /** Answers being written. */
  get active(): number {
    return this.running;
  }

  /** Places an organisation holds now (answers being written). */
  heldBy(tenantId: string): number {
    return this.runningBy.get(tenantId) ?? 0;
  }

  /** Questions of an organisation waiting for a place. */
  waitingFor(tenantId: string): number {
    return this.queues.get(tenantId)?.length ?? 0;
  }

  /**
   * Wait for a place to write an answer for this organisation. Rejects with the signal's reason if it is aborted while
   * waiting (the question leaves the queue). Every place taken is given back with release(tenantId), once.
   */
  acquire(tenantId: string, signal: AbortSignal): Promise<void> {
    if (this.running < this.max) {
      this.take(tenantId);
      return Promise.resolve();
    }
    if (signal.aborted) return Promise.reject(signal.reason ?? new Error("cancelled"));
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        tenantId,
        seq: this.seq++,
        go: () => {
          signal.removeEventListener("abort", stop);
          resolve();
        },
      };
      const stop = () => {
        if (this.remove(waiter)) reject(signal.reason ?? new Error("cancelled"));
      };
      signal.addEventListener("abort", stop, { once: true });
      const queue = this.queues.get(tenantId);
      if (queue) queue.push(waiter);
      else this.queues.set(tenantId, [waiter]);
      this.waitingCount++;
    });
  }

  /** Give back a place taken by acquire(tenantId): it goes to the next question by the rule above. */
  release(tenantId: string): void {
    const n = (this.runningBy.get(tenantId) ?? 0) - 1;
    if (n > 0) this.runningBy.set(tenantId, n);
    else this.runningBy.delete(tenantId);
    this.running = Math.max(0, this.running - 1);
    while (this.running < this.max) {
      const next = this.next();
      if (!next) return;
      this.remove(next);
      this.take(next.tenantId);
      next.go();
    }
  }

  private take(tenantId: string): void {
    this.running++;
    this.runningBy.set(tenantId, (this.runningBy.get(tenantId) ?? 0) + 1);
  }

  /** The first question of the organisation holding the fewest places; between equals, the one that waited longest. */
  private next(): Waiter | null {
    let best: Waiter | null = null;
    let bestHeld = Infinity;
    for (const [tenantId, queue] of this.queues) {
      const head = queue[0];
      if (!head) continue;
      const held = this.heldBy(tenantId);
      if (held < bestHeld || (held === bestHeld && best && head.seq < best.seq)) {
        best = head;
        bestHeld = held;
      }
    }
    return best;
  }

  private remove(waiter: Waiter): boolean {
    const queue = this.queues.get(waiter.tenantId);
    const i = queue ? queue.indexOf(waiter) : -1;
    if (!queue || i < 0) return false;
    queue.splice(i, 1);
    if (!queue.length) this.queues.delete(waiter.tenantId);
    this.waitingCount--;
    return true;
  }
}

/**
 * The places one organisation may hold at once (answers being written or waiting). Past its share, an organisation's
 * new questions are refused while another organisation holds a place; alone, it may take more. The places it holds are
 * never taken back: when another arrives, it only gets no new ones until it is below its share again.
 */
export class TenantShares {
  private readonly held = new Map<string, number>();

  /** `share`: unset = no limit. `cap`: the share holds for an organisation alone too. */
  constructor(
    private readonly share: number = Infinity,
    private readonly cap = false,
  ) {}

  /** Places the organisation holds now. */
  heldBy(tenantId: string): number {
    return this.held.get(tenantId) ?? 0;
  }

  /** Take a place for the organisation, or null when it holds its share already. The function gives it back, once. */
  take(tenantId: string): (() => void) | null {
    const n = this.heldBy(tenantId);
    if (n >= this.share && (this.cap || this.othersHold(tenantId))) return null;
    this.held.set(tenantId, n + 1);
    let given = false;
    return () => {
      if (given) return;
      given = true;
      const left = this.heldBy(tenantId) - 1;
      if (left > 0) this.held.set(tenantId, left);
      else this.held.delete(tenantId);
    };
  }

  /** Another organisation holds a place (an organisation is in `held` only while it holds some). */
  private othersHold(tenantId: string): boolean {
    return this.held.size > (this.held.has(tenantId) ? 1 : 0);
  }
}
