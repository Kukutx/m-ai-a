import type { PageEntry } from "../registry";

export default { load: () => import("./SettingsPage").then((m) => m.SettingsPage) } satisfies PageEntry;
