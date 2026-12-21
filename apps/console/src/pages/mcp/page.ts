import type { PageEntry } from "../registry";

export default { load: () => import("./McpPage").then((m) => m.McpPage) } satisfies PageEntry;
