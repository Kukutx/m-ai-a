/** `manual` sources: documents uploaded as files or pushed through the API (PUT .../documents); a sync reads nothing. */
import type { SourceConnector } from "./connector.js";

export const manualConnector: SourceConnector = {
  type: "manual",
  title: "Manual / API push",
  description: "Upload files or push documents through the API after adding the source.",
  intake: "documents",
  unit: "pages",
  address: false,
  credentials: false,
  list: false,
  schedule: { defaultHours: null, maxHours: null },
};
