/**
 * Readers of files that go wrong: the Worker that node:worker_threads gives is another one meanwhile, for each PDF and
 * Word file read. A text reader already started goes on.
 */
import { EventEmitter } from "node:events";
import { createRequire, syncBuiltinESMExports } from "node:module";
import type * as Threads from "node:worker_threads";

async function withWorker<T>(other: unknown, run: () => Promise<T>): Promise<T> {
  const threads = createRequire(import.meta.url)("node:worker_threads") as typeof Threads;
  const { Worker } = threads;
  const use = (w: unknown) => {
    Object.assign(threads, { Worker: w });
    syncBuiltinESMExports();
  };
  use(other);
  try {
    return await run();
  } finally {
    use(Worker);
  }
}

/** No thread for a new reader, as on a server that has none left: it is busy. */
export const withoutThreads = <T>(run: () => Promise<T>): Promise<T> =>
  withWorker(
    class {
      constructor() {
        throw new Error("no thread");
      }
    },
    run,
  );

/** Readers that end with no answer. */
export const withMuteReaders = <T>(run: () => Promise<T>): Promise<T> =>
  withWorker(
    class extends EventEmitter {
      stdout = { resume: () => {} };
      stderr = { resume: () => {} };
      constructor() {
        super();
        setImmediate(() => this.emit("exit", 0));
      }
      terminate = async () => 0;
    },
    run,
  );
