import type { PageEntry } from "../registry";

export default { load: () => import("./TeamPage").then((m) => m.TeamPage) } satisfies PageEntry;
