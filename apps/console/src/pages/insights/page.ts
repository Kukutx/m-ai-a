import type { PageEntry } from "../registry";

export default { load: () => import("./InsightsPage").then((m) => m.InsightsPage) } satisfies PageEntry;
