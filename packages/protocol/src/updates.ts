import { z } from "zod";
import { VersionNotes } from "./consoleHelp.js";

/** A newer version of the product than the one running (1.0.55). */
export const AvailableUpdate = z.object({
  version: z.string(),
  /** The notes for customers of every version after the running one up to this one, newest first («Prima di aggiornare» included). */
  notes: z.array(VersionNotes),
  /** No notes could be read here: read them on the release's page (`releaseUrl`) before updating. */
  notesMissing: z.boolean(),
  /** The release's page (https); null when the release names none. */
  releaseUrl: z.string().nullable(),
  /** The command that updates this installation (the server's UPDATE_COMMAND); null when none is set. */
  command: z.string().nullable(),
});
export type AvailableUpdate = z.infer<typeof AvailableUpdate>;

/** A clock time, HH:MM on 24 hours. */
const ClockTime = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "a time such as 02:00");

/** The last nightly update the installation started, as its server recorded it. */
export const NightUpdateRun = z.object({
  /** The version it updated to. */
  version: z.string(),
  /** The version it ran before. */
  from: z.string(),
  startedAt: z.string(),
  /** Null while it runs (or when the host stopped before it told the server). */
  finishedAt: z.string().nullable(),
  outcome: z.enum(["running", "ok", "failed"]),
  /**
   * The step that failed: the backup, the update itself (which put the previous version back), or `interrupted`: the
   * run told no outcome within NIGHT_RUN_LIMIT (the host restarted, or a step hung), so the version is tried again.
   */
  step: z.enum(["backup", "update", "interrupted"]).nullable(),
  /** The version the server ran when the outcome was recorded; null while running, or for a run recorded before it. */
  running: z.string().nullable().optional(),
});
export type NightUpdateRun = z.infer<typeof NightUpdateRun>;

/** A newer version the nightly update leaves alone until it has been out for the days whoever runs the server chose (1.0.59). */
export const NightUpdateWait = z.object({
  version: z.string(),
  /** From when it is installed at night, unless a newer one comes out before; null when its release date is not known: never by itself. */
  until: z.string().nullable(),
});
export type NightUpdateWait = z.infer<typeof NightUpdateWait>;

/**
 * «Aggiorna automaticamente di notte» (1.0.55): the server records the choice and the window; the host's update script
 * (deploy/single-server/night-upgrade.sh, run by cron) reads it and runs the one-command update in the window.
 */
export const NightUpdateView = z.object({
  enabled: z.boolean(),
  /** The window, on the clock of `timeZone`; `from` later than `to` crosses midnight. */
  from: z.string(),
  to: z.string(),
  /** An IANA time zone (Europe/Rome); null until saved, then the console proposes the browser's. */
  timeZone: z.string().nullable(),
  /** Whether this person's organisation may change it (not on a shared installation). */
  editable: z.boolean(),
  /** Whether whoever runs the server allows it (NIGHT_UPDATE=true); off, it cannot be turned on. */
  allowed: z.boolean(),
  lastRun: NightUpdateRun.nullable(),
  /**
   * When the host's update script last asked whether to update (every quarter of an hour where it is set up); null
   * when none ever did, so turning it on changes nothing until whoever manages the server sets the script up.
   */
  hostAskedAt: z.string().nullable(),
  /** The version found that waits only for its age (1.0.59); null when none does, or the nightly update is off. */
  waiting: NightUpdateWait.nullable(),
});
export type NightUpdateView = z.infer<typeof NightUpdateView>;

/** A change of the nightly update: fields left out stay as they are. */
export const NightUpdatePatch = z
  .object({
    enabled: z.boolean().optional(),
    from: ClockTime.optional(),
    to: ClockTime.optional(),
    timeZone: z.string().min(1).max(64).optional(),
  })
  .strict();
export type NightUpdatePatch = z.infer<typeof NightUpdatePatch>;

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
  /** The nightly update: off unless an owner or admin turns it on. */
  night: NightUpdateView,
});
export type UpdatesView = z.infer<typeof UpdatesView>;
