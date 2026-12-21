import { z } from "zod";
import { VersionNotes } from "./consoleHelp.js";

/** A newer version of the product than the one running (1.0.55). */
export const AvailableUpdate = z.object({
  version: z.string(),
  /** The notes for customers of every version after the running one up to this one, newest first («Prima di aggiornare» included). */
  notes: z.array(VersionNotes),
  /** The command that updates this installation (the server's UPDATE_COMMAND); null when none is set. */
  command: z.string().nullable(),
});
export type AvailableUpdate = z.infer<typeof AvailableUpdate>;

export const UpdatesView = z.object({
  /** The version the server runs. */
  version: z.string(),
  /** Whether the server asks for newer versions (UPDATE_CHECK). */
  checking: z.boolean(),
  /** When it last asked; null before the first time. */
  checkedAt: z.string().nullable(),
  /** The newer version; null when there is none, the check is off or failed, or the installation is shared. */
  available: AvailableUpdate.nullable(),
  /**
   * The installation hosts several organisations, or a platform operator runs it: its operator updates it, so
   * organisations are not told.
   */
  shared: z.boolean(),
});
export type UpdatesView = z.infer<typeof UpdatesView>;
