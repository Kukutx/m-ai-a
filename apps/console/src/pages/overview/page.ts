import type { PageEntry } from "../registry";

export default { load: () => import("./OverviewPage").then((m) => m.OverviewPage) } satisfies PageEntry;
