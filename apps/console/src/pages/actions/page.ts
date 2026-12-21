import type { PageEntry } from "../registry";

export default { load: () => import("./ActionsPage").then((m) => m.ActionsPage) } satisfies PageEntry;
