import type { PageEntry } from "../registry";

export default { load: () => import("./HoursPage").then((m) => m.HoursPage) } satisfies PageEntry;
