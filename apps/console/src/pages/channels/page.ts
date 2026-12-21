import type { PageEntry } from "../registry";

export default { load: () => import("./ChannelsPage").then((m) => m.ChannelsPage) } satisfies PageEntry;
