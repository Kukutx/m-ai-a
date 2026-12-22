import type { PageEntry } from "../registry";

export default { load: () => import("./UsagePage").then((m) => m.UsagePage) } satisfies PageEntry;
