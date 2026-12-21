import type { PageEntry } from "../registry";

export default { load: () => import("./AssistantsPage").then((m) => m.AssistantsPage) } satisfies PageEntry;
