import type { PageEntry } from "../registry";

export default { load: () => import("./PlaybooksPage").then((m) => m.PlaybooksPage) } satisfies PageEntry;
