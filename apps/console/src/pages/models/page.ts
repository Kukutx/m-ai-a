import type { PageEntry } from "../registry";

export default { load: () => import("./ModelsPage").then((m) => m.ModelsPage) } satisfies PageEntry;
