import type { PageEntry } from "../registry";

export default { load: () => import("./EvalsPage").then((m) => m.EvalsPage) } satisfies PageEntry;
