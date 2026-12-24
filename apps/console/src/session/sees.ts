/**
 * What a person may see, as one text to compare: their sites and what they may do. Once it is another one, nothing that was
 * read before is shown (session.tsx, `readAgain`).
 */
import type { Me } from "@m-ai-a/protocol";

export const seesOf = (me: Pick<Me, "widgetScope" | "permissions">): string => JSON.stringify([me.widgetScope ?? null, me.permissions]);
