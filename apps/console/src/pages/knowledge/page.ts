import type { PageEntry } from "../registry";

export default { load: () => import("./KnowledgePage").then((m) => m.KnowledgePage) } satisfies PageEntry;
