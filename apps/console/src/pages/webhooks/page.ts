import type { PageEntry } from "../registry";

export default { load: () => import("./WebhooksPage").then((m) => m.WebhooksPage) } satisfies PageEntry;
