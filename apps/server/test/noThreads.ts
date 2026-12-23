/**
 * Runs with no thread for a new reader of files, as on a server that has none left: every PDF and Word file read
 * meanwhile finds the server busy. A text reader already started goes on.
 */
import { createRequire, syncBuiltinESMExports } from "node:module";
import type * as Threads from "node:worker_threads";

export async function withoutThreads<T>(run: () => Promise<T>): Promise<T> {
  const threads = createRequire(import.meta.url)("node:worker_threads") as typeof Threads;
  const { Worker } = threads;
  const use = (w: unknown) => {
    Object.assign(threads, { Worker: w });
    syncBuiltinESMExports();
  };
  use(
    class {
      constructor() {
        throw new Error("no thread");
      }
    },
  );
  try {
    return await run();
  } finally {
    use(Worker);
  }
}
