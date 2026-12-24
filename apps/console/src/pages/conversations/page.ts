import type { PageEntry } from "../registry";

export default { load: () => import("./ConversationsPage").then((m) => m.ConversationsPage) } satisfies PageEntry;
