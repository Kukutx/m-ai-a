import type { PageEntry } from "../registry";

export default { load: () => import("./WidgetsPage").then((m) => m.WidgetsPage) } satisfies PageEntry;
