/**
 * «Aggiorna automaticamente di notte» (1.0.55), off unless whoever runs the server allows it (NIGHT_UPDATE=true) and an
 * owner or admin turns it on. The server only records the choice and its window (instance_settings 'night-update') and
 * the last run ('night-update-run'). The host's update script (deploy/single-server/night-upgrade.sh, run by cron) asks
 * it whether to update now (`due`, cli/updates.ts), runs the installation's one-command update (backup, readiness,
 * rollback) and tells it the outcome (`report`), which the organisation's owners and admins receive by e-mail. A
 * version is tried once: after a failure, the next try is for a newer version, and a person updates to this one with
 * the command the Overview shows. A run that tells no outcome within NIGHT_RUN_LIMIT_MS (the host restarted) counts as
 * interrupted, and that version is tried again. A version waits NIGHT_UPDATE_MIN_AGE_DAYS after its release, and one
 * whose notes have «Prima di aggiornare», or could not be read, is left to a person.
 */
import type { NightUpdatePatch, NightUpdateRun, NightUpdateWait } from "@m-ai-a/protocol";
import { parseArgs } from "node:util";
import type { Logger } from "pino";
import { mailLanguage, type MailLanguage } from "../auth/mailTexts.js";
import type { Sql } from "../db/pool.js";
import { badRequest } from "../lib/errors.js";
import type { Language } from "../i18n/messages.js";
import { organizationForPeople } from "../lib/firstRunOrganization.js";
import { followInstallationLanguage } from "../lib/installation.js";
import { readInstanceSetting, tenantMayChangeInstance, writeInstanceSetting } from "../lib/instanceSettings.js";
import { trySend, type Mailer } from "../lib/mail.js";
import { availableUpdate, BEFORE, readUpdateCheck, type UpdateCheck } from "./releases.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export const NIGHT_KEY = "night-update";
export const NIGHT_RUN_KEY = "night-update-run";
/** When the host's update script last asked (any answer): the console says when no script asks. */
export const NIGHT_HOST_KEY = "night-update-host";
/** The window until someone chooses another: the quietest hours for a public office's assistant. */
export const NIGHT_DEFAULTS = { from: "02:00", to: "05:00" } as const;
/** A run still «running» after this long told no outcome (the host restarted, or a step outlived its timeout). */
export const NIGHT_RUN_LIMIT_MS = 2 * 3_600_000;

export interface NightSetting {
  enabled: boolean;
  from: string;
  to: string;
  timeZone: string | null;
}

const CLOCK = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** Whether this runtime knows the IANA time zone. */
export function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const clock = (raw: unknown, fallback: string): string => (typeof raw === "string" && CLOCK.test(raw) ? raw : fallback);

/** A stored value as a setting: anything unreadable is the default, so off. */
export function nightSetting(raw: unknown): NightSetting {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    enabled: o.enabled === true,
    from: clock(o.from, NIGHT_DEFAULTS.from),
    to: clock(o.to, NIGHT_DEFAULTS.to),
    timeZone: typeof o.timeZone === "string" && validTimeZone(o.timeZone) ? o.timeZone : null,
  };
}

export async function readNightSetting(sql: Tx): Promise<NightSetting> {
  return nightSetting((await readInstanceSetting(sql, NIGHT_KEY)).value);
}

const invalid = (path: string, message: string, reason: string) => badRequest("invalid body", [{ path, message, code: "custom", reason }]);

/**
 * Saves a change (fields left out stay); null when a tenant may not change it (several tenants). 400 for a time zone
 * this server does not know, an empty window, or turning it on with no time zone to read the window in.
 */
export async function writeNightSetting(sql: Tx, patch: NightUpdatePatch, by: { name: string | null; tenantId: string | null }): Promise<NightSetting | null> {
  if (patch.timeZone !== undefined && !validTimeZone(patch.timeZone)) throw invalid("timeZone", "must be a time zone such as Europe/Rome", "time_zone_unknown");
  const next = { ...(await readNightSetting(sql)), ...patch };
  if (next.from === next.to) throw invalid("to", "must differ from the start of the window", "window_empty");
  if (next.enabled && !next.timeZone) throw invalid("timeZone", "is needed to read the window", "time_zone_missing");
  const saved = await writeInstanceSetting(sql, NIGHT_KEY, { ...patch }, by);
  return saved && nightSetting(saved.value);
}

/** Minutes since midnight on the clock of `timeZone`. */
export function clockMinutes(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return n("hour") * 60 + n("minute");
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/**
 * Whether `now` falls in the window (start included, end not); a window whose start is later than its end crosses
 * midnight, and one whose start is its end is empty (a stored value the console would refuse).
 */
export function inWindow(now: Date, s: Pick<NightSetting, "from" | "to" | "timeZone">): boolean {
  const m = clockMinutes(now, s.timeZone ?? "UTC");
  const from = minutes(s.from);
  const to = minutes(s.to);
  if (from === to) return false;
  return from < to ? m >= from && m < to : m >= from || m < to;
}

export type NightReason =
  | "host_off"
  | "off"
  | "shared"
  | "outside_window"
  | "check_off"
  | "no_update"
  | "too_new"
  | "needs_person"
  | "already_tried";
export type NightDecision = { due: true; version: string } | { due: false; reason: NightReason };

const DAY_MS = 86_400_000;

/** A run still «running» after NIGHT_RUN_LIMIT_MS: it will tell no outcome. */
export const staleRun = (run: NightUpdateRun, now: Date): boolean => run.outcome === "running" && now.getTime() - Date.parse(run.startedAt) >= NIGHT_RUN_LIMIT_MS;

interface NightQuestion {
  /** Whether whoever runs the server allows it (NIGHT_UPDATE). */
  allowed: boolean;
  /** NIGHT_UPDATE_MIN_AGE_DAYS: a release younger than this, or of unknown age, waits. */
  minAgeDays: number;
  setting: NightSetting;
  shared: boolean;
  checking: boolean;
  check: UpdateCheck | null;
  version: string;
  lastRun: NightUpdateRun | null;
  now: Date;
}

/** Whether the host should update now, and to which version. */
export function nightDue(x: NightQuestion): NightDecision {
  // The host's decision first: an organisation's admin cannot make the host run its update script.
  if (!x.allowed) return { due: false, reason: "host_off" };
  if (!x.setting.enabled) return { due: false, reason: "off" };
  // On a server of several organisations, or with a platform operator, the operator updates it.
  if (x.shared) return { due: false, reason: "shared" };
  if (!inWindow(x.now, x.setting)) return { due: false, reason: "outside_window" };
  return versionDue(x);
}

/** Whether the version the check found is to be installed, whatever the hour. */
function versionDue(x: NightQuestion): NightDecision {
  if (!x.checking) return { due: false, reason: "check_off" };
  const next = availableUpdate(x.check, x.version);
  if (!next) return { due: false, reason: "no_update" };
  const published = x.check?.publishedAt ? Date.parse(x.check.publishedAt) : NaN;
  if (x.minAgeDays > 0 && !(x.now.getTime() - published >= x.minAgeDays * DAY_MS)) return { due: false, reason: "too_new" };
  // Steps a person takes before updating, or notes nobody could read: a person updates.
  if (x.check?.notesFailed || next.notesMissing || next.notes.some((v) => v.sections.some((s) => s.heading === BEFORE && s.items.length > 0))) {
    return { due: false, reason: "needs_person" };
  }
  // An interrupted run tells nothing about the version: it is tried again. So is one still «running» past the limit,
  // which the claim then closes as interrupted.
  if (x.lastRun?.version === next.version && x.lastRun.step !== "interrupted" && !staleRun(x.lastRun, x.now)) return { due: false, reason: "already_tried" };
  return { due: true, version: next.version };
}

/**
 * The version that only its age holds back, for the console to say: from when the nightly update installs it (`until`;
 * null: its release date is not known, so never by itself). A newer release takes its place and starts the wait again.
 * Null when the nightly update is off, or something else holds the version back.
 */
export function nightWaiting(x: NightQuestion): NightUpdateWait | null {
  if (!x.allowed || !x.setting.enabled || x.shared) return null;
  const now = versionDue(x);
  if (now.due || now.reason !== "too_new") return null;
  const then = versionDue({ ...x, minAgeDays: 0 });
  if (!then.due) return null;
  const published = x.check?.publishedAt ? Date.parse(x.check.publishedAt) : NaN;
  return { version: then.version, until: Number.isNaN(published) ? null : new Date(published + x.minAgeDays * DAY_MS).toISOString() };
}

const OUTCOMES = ["running", "ok", "failed"] as const;
const STEPS = ["backup", "update", "interrupted"] as const;

/** The last run, or null before the first (or when unreadable). */
export async function readNightRun(sql: Tx): Promise<NightUpdateRun | null> {
  const v = (await readInstanceSetting(sql, NIGHT_RUN_KEY)).value as Record<string, unknown>;
  if (typeof v?.version !== "string" || typeof v.startedAt !== "string") return null;
  return {
    version: v.version,
    from: typeof v.from === "string" ? v.from : "",
    startedAt: v.startedAt,
    finishedAt: typeof v.finishedAt === "string" ? v.finishedAt : null,
    outcome: (OUTCOMES as readonly unknown[]).includes(v.outcome) ? (v.outcome as NightUpdateRun["outcome"]) : "running",
    step: (STEPS as readonly unknown[]).includes(v.step) ? (v.step as NightUpdateRun["step"]) : null,
    running: typeof v.running === "string" ? v.running : null,
  };
}

/**
 * Records that the host starts updating to `version`, in one statement that holds only when no run for that version was
 * recorded yet, or the one recorded was interrupted: of two hosts (or two runs) asking at once, one starts. False when
 * one was already recorded.
 */
export async function claimNightRun(sql: Tx, version: string, from: string, now: Date): Promise<boolean> {
  const run: NightUpdateRun = { version, from, startedAt: now.toISOString(), finishedAt: null, outcome: "running", step: null };
  const rows = await sql`
    INSERT INTO instance_settings (key, value, updated_at, updated_by, updated_by_tenant)
    VALUES (${NIGHT_RUN_KEY}, ${sql.json(run as never)}, now(), NULL, NULL)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = NULL, updated_by_tenant = NULL
    WHERE instance_settings.value->>'version' IS DISTINCT FROM EXCLUDED.value->>'version'
       OR instance_settings.value->>'step' = 'interrupted'
    RETURNING key`;
  return rows.length > 0;
}

/**
 * Closes a run still «running» after NIGHT_RUN_LIMIT_MS as failed at step «interrupted», in one statement that holds
 * only for that run (of two askers, one closes it and e-mails). The closed run, or null.
 */
export async function closeStaleNightRun(sql: Tx, now: Date): Promise<NightUpdateRun | null> {
  const run = await readNightRun(sql);
  return run && staleRun(run, now) ? closeNightRunInterrupted(sql, run, now) : null;
}

/** Closes `run` as interrupted if it is still the run recorded and still «running»; null when another caller did. */
export async function closeNightRunInterrupted(sql: Tx, run: NightUpdateRun, now: Date): Promise<NightUpdateRun | null> {
  const done: NightUpdateRun = { ...run, finishedAt: now.toISOString(), outcome: "failed", step: "interrupted" };
  const rows = await sql`
    UPDATE instance_settings SET value = ${sql.json(done as never)}, updated_at = now()
    WHERE key = ${NIGHT_RUN_KEY} AND value->>'outcome' = 'running' AND value->>'startedAt' = ${run.startedAt}
    RETURNING key`;
  return rows.length > 0 ? done : null;
}

/** Notes that the host's update script asked now. */
export async function noteHostAsked(sql: Tx, now: Date): Promise<void> {
  await sql`
    INSERT INTO instance_settings (key, value, updated_at, updated_by, updated_by_tenant)
    VALUES (${NIGHT_HOST_KEY}, ${sql.json({ askedAt: now.toISOString() } as never)}, now(), NULL, NULL)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
}

/** When the host's update script last asked; null when none ever did. */
export async function hostAskedAt(sql: Tx): Promise<string | null> {
  const v = (await readInstanceSetting(sql, NIGHT_HOST_KEY)).value as { askedAt?: unknown };
  return typeof v?.askedAt === "string" ? v.askedAt : null;
}

/**
 * Records how the run ended, as the host tells it. «ok» from a server that does not run the new version is a failure of
 * the update. Null when no run is waiting for its outcome.
 */
export async function finishNightRun(sql: Tx, x: { outcome: "ok" | "failed"; step: NightUpdateRun["step"]; running: string; now: Date }): Promise<NightUpdateRun | null> {
  const run = await readNightRun(sql);
  if (!run || run.outcome !== "running") return null;
  const ok = x.outcome === "ok" && x.running === run.version;
  const done: NightUpdateRun = { ...run, finishedAt: x.now.toISOString(), outcome: ok ? "ok" : "failed", step: ok ? null : (x.step ?? "update"), running: x.running };
  await sql`UPDATE instance_settings SET value = ${sql.json(done as never)}, updated_at = now() WHERE key = ${NIGHT_RUN_KEY}`;
  return done;
}

type Outcome = { organisation: string; run: NightUpdateRun; running: string };

/**
 * What the e-mail says happened, by what the server runs now (not by what the script meant to do): «ok»; the backup
 * failed; the run was interrupted; the new version runs but a step after it failed; the previous version is back; or
 * the server runs another version.
 */
type MailCase = "ok" | "backup" | "interrupted" | "updated" | "back" | "other";

function mailCase(run: NightUpdateRun, running: string): MailCase {
  if (run.outcome === "ok") return "ok";
  if (run.step === "backup") return "backup";
  if (run.step === "interrupted") return "interrupted";
  if (running === run.version) return "updated";
  return running === run.from ? "back" : "other";
}

/** The e-mail about a run's outcome: versions and the failed step only, never a log line. */
export function nightMail(o: Outcome, lang: MailLanguage = mailLanguage()): { subject: string; text: string } {
  const { organisation: org, run, running } = o;
  const v = run.version;
  const T: Record<MailLanguage, Record<MailCase, [string, string]>> = {
    it: {
      ok: [
        `${org}: assistente aggiornato alla versione ${v}`,
        `Stanotte il server dell'assistente di ${org} si è aggiornato da solo dalla versione ${run.from} alla ${v}, come scelto in Impostazioni, Aggiornamenti. Prima è stata fatta una copia di sicurezza del database.\n\nChe cosa cambia: Novità, nell'aiuto della console.`,
      ],
      backup: [
        `${org}: aggiornamento notturno non riuscito`,
        `Stanotte l'aggiornamento automatico del server dell'assistente di ${org} alla versione ${v} non è partito: la copia di sicurezza del database non è riuscita. Il server ha la versione ${running}.\n\nChi gestisce il server trova il motivo nei messaggi di backup.sh. Il server non riprova questa versione da solo: si aggiorna con il comando che la Panoramica della console mostra.`,
      ],
      interrupted: [
        `${org}: aggiornamento notturno interrotto`,
        `L'aggiornamento automatico del server dell'assistente di ${org} alla versione ${v} si è interrotto: in due ore non ha comunicato com'è andato (per esempio il server si è riavviato). Ora il server ha la versione ${running}.\n\nChi gestisce il server trova i messaggi in /var/log/m-ai-a-night-upgrade.log. Il server riprova questa versione nella prossima finestra notturna.`,
      ],
      updated: [
        `${org}: assistente aggiornato alla versione ${v}, un passo non è riuscito`,
        `Stanotte il server dell'assistente di ${org} si è aggiornato dalla versione ${run.from} alla ${v} e ora ha la ${v}, ma un passo dell'aggiornamento dopo l'avvio non è riuscito.\n\nChi gestisce il server controlla i messaggi di upgrade.sh in /var/log/m-ai-a-night-upgrade.log.`,
      ],
      back: [
        `${org}: aggiornamento notturno non riuscito`,
        `Stanotte l'aggiornamento automatico del server dell'assistente di ${org} alla versione ${v} non è riuscito, e il server ha di nuovo la versione precedente, la ${running}.\n\nChi gestisce il server trova il motivo nei messaggi di upgrade.sh. Il server non riprova questa versione da solo: si aggiorna con il comando che la Panoramica della console mostra.`,
      ],
      other: [
        `${org}: aggiornamento notturno non riuscito`,
        `Stanotte l'aggiornamento automatico del server dell'assistente di ${org} dalla versione ${run.from} alla ${v} non è riuscito. Ora il server ha la versione ${running}.\n\nChi gestisce il server trova il motivo nei messaggi di upgrade.sh e controlla il server. Il server non riprova questa versione da solo.`,
      ],
    },
    en: {
      ok: [
        `${org}: assistant updated to version ${v}`,
        `Tonight the server of ${org}'s assistant updated itself from version ${run.from} to ${v}, as chosen in Settings, Updates. A backup of the database was made first.\n\nWhat changes: What's new, in the console's help.`,
      ],
      backup: [
        `${org}: the nightly update did not succeed`,
        `Tonight the automatic update of ${org}'s assistant server to version ${v} did not start: the database backup failed. The server runs version ${running}.\n\nWhoever manages the server finds the reason in the messages of backup.sh. The server does not try this version again by itself: update it with the command the console's Overview shows.`,
      ],
      interrupted: [
        `${org}: the nightly update was interrupted`,
        `The automatic update of ${org}'s assistant server to version ${v} was interrupted: it told no outcome within two hours (for example, the server restarted). The server now runs version ${running}.\n\nWhoever manages the server finds its messages in /var/log/m-ai-a-night-upgrade.log. The server tries this version again in the next night window.`,
      ],
      updated: [
        `${org}: assistant updated to version ${v}, one step failed`,
        `Tonight the server of ${org}'s assistant updated from version ${run.from} to ${v} and now runs ${v}, but a step of the update after the start failed.\n\nWhoever manages the server checks the messages of upgrade.sh in /var/log/m-ai-a-night-upgrade.log.`,
      ],
      back: [
        `${org}: the nightly update did not succeed`,
        `Tonight the automatic update of ${org}'s assistant server to version ${v} did not succeed, and the server runs the previous version, ${running}, again.\n\nWhoever manages the server finds the reason in the messages of upgrade.sh. The server does not try this version again by itself: update it with the command the console's Overview shows.`,
      ],
      other: [
        `${org}: the nightly update did not succeed`,
        `Tonight the automatic update of ${org}'s assistant server from version ${run.from} to ${v} did not succeed. The server now runs version ${running}.\n\nWhoever manages the server finds the reason in the messages of upgrade.sh and checks the server. The server does not try this version again by itself.`,
      ],
    },
    zh: {
      ok: [
        `${org}：助手已更新到 ${v} 版`,
        `今晚 ${org} 的助手服务器已按“设置 > 更新”中的选择自动从 ${run.from} 版更新到 ${v} 版。更新前已备份数据库。\n\n更新内容：见控制台帮助中的“新功能”。`,
      ],
      backup: [
        `${org}：夜间自动更新未成功`,
        `今晚 ${org} 的助手服务器自动更新到 ${v} 版没有开始：数据库备份失败。服务器运行 ${running} 版。\n\n服务器管理员可在 backup.sh 的输出中找到原因。服务器不会自动重试此版本：请用控制台“概览”中显示的命令更新。`,
      ],
      interrupted: [
        `${org}：夜间自动更新中断`,
        `${org} 的助手服务器自动更新到 ${v} 版时中断：两小时内未报告结果（例如服务器重启）。服务器现在运行 ${running} 版。\n\n服务器管理员可在 /var/log/m-ai-a-night-upgrade.log 中查看输出。服务器会在下一个夜间时段重试此版本。`,
      ],
      updated: [
        `${org}：助手已更新到 ${v} 版，有一步未成功`,
        `今晚 ${org} 的助手服务器已从 ${run.from} 版更新到 ${v} 版，现在运行 ${v} 版，但启动后的一个更新步骤未成功。\n\n服务器管理员请查看 /var/log/m-ai-a-night-upgrade.log 中 upgrade.sh 的输出。`,
      ],
      back: [
        `${org}：夜间自动更新未成功`,
        `今晚 ${org} 的助手服务器自动更新到 ${v} 版未成功，服务器已恢复运行之前的 ${running} 版。\n\n服务器管理员可在 upgrade.sh 的输出中找到原因。服务器不会自动重试此版本：请用控制台“概览”中显示的命令更新。`,
      ],
      other: [
        `${org}：夜间自动更新未成功`,
        `今晚 ${org} 的助手服务器从 ${run.from} 版自动更新到 ${v} 版未成功。服务器现在运行 ${running} 版。\n\n服务器管理员可在 upgrade.sh 的输出中找到原因并检查服务器。服务器不会自动重试此版本。`,
      ],
    },
  };
  const [subject, text] = T[lang][mailCase(run, running)];
  return { subject, text };
}

/** E-mails the outcome to every owner and admin of the installation's organisation; how many were sent. */
export async function mailNightOutcome(sql: Tx, mailer: Mailer, log: Pick<Logger, "warn">, run: NightUpdateRun, running: string): Promise<number> {
  if (!mailer.configured) return 0;
  const people = await sql<{ email: string; tenant_id: string; name: string }[]>`
    SELECT u.email, u.tenant_id, t.name FROM console_users u JOIN tenants t ON t.id = u.tenant_id
    WHERE u.role IN ('owner', 'admin') AND NOT u.disabled ORDER BY u.email`;
  let sent = 0;
  for (const p of people) {
    const organisation = await organizationForPeople(sql, { id: p.tenant_id, name: p.name });
    if (await trySend(mailer, log, "night-update", { to: p.email, ...nightMail({ organisation, run, running }) })) sent++;
  }
  return sent;
}

export interface NightCommandDeps {
  sql: Sql;
  /** The version this server runs. */
  version: string;
  checking: boolean;
  /** NIGHT_UPDATE: whoever runs the server allows the nightly update. */
  allowed: boolean;
  /** NIGHT_UPDATE_MIN_AGE_DAYS. */
  minAgeDays: number;
  platformApi: boolean;
  /** DEFAULT_LANGUAGE: the e-mails' language until one is chosen in the console. */
  language: Language;
  mailer: Mailer;
  log: Pick<Logger, "warn">;
  print: (line: string) => void;
  now?: Date;
}

export const NIGHT_USAGE = [
  "due [--claim | --now <ISO time>]   whether to update now: \"version=x.y.z\" and exit 0, or \"not due: <reason>\" and exit 3",
  "report --outcome ok|failed [--step backup|update]   records how the update ended and e-mails the owners and admins",
].join("\n");

/** The nightly update's commands (cli/updates.ts); the exit code. 2: a wrong command, nothing changed. */
export async function nightCommand(argv: string[], d: NightCommandDeps): Promise<number> {
  let cmd: string | undefined;
  let o: { claim?: boolean; now?: string; outcome?: string; step?: string };
  try {
    const parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { claim: { type: "boolean" }, now: { type: "string" }, outcome: { type: "string" }, step: { type: "string" } },
    });
    if (parsed.positionals.length > 1) throw new Error(`unexpected ${parsed.positionals[1]}`);
    cmd = parsed.positionals[0];
    o = parsed.values;
  } catch (err) {
    d.print(`${(err as Error).message}\n${NIGHT_USAGE}`);
    return 2;
  }
  // The e-mails go out from this process, not from the server: in the language chosen in the console, as the server's.
  await followInstallationLanguage(d.sql, d.language, d.log);
  // Whether this installation's organisation may hear of runs: on a shared one the operator updates it.
  const mayTell = async () => tenantMayChangeInstance(d.sql, d.platformApi);
  if (cmd === "due") {
    // A run goes by the clock: another time is only for asking.
    if (o.claim && o.now) {
      d.print(`--now: only without --claim\n${NIGHT_USAGE}`);
      return 2;
    }
    const now = o.now ? new Date(o.now) : (d.now ?? new Date());
    if (Number.isNaN(now.getTime())) {
      d.print(`--now: not a time\n${NIGHT_USAGE}`);
      return 2;
    }
    // The real clock, not --now: the console tells whether a script asks at all.
    const real = d.now ?? new Date();
    await noteHostAsked(d.sql, real);
    // A run that never told its outcome: the owners and admins hear of it, and the version is tried again. Not on a
    // dry run, which changes nothing (Settings shows such a run as interrupted all the same).
    const shared = !(await mayTell());
    const stale = o.claim ? await closeStaleNightRun(d.sql, real) : null;
    if (stale && !shared) await mailNightOutcome(d.sql, d.mailer, d.log, stale, d.version);
    const decision = nightDue({
      allowed: d.allowed,
      minAgeDays: d.minAgeDays,
      setting: await readNightSetting(d.sql),
      shared,
      checking: d.checking,
      check: d.checking ? await readUpdateCheck(d.sql) : null,
      version: d.version,
      lastRun: await readNightRun(d.sql),
      now,
    });
    if (!decision.due) {
      d.print(`not due: ${decision.reason}`);
      return 3;
    }
    if (o.claim && !(await claimNightRun(d.sql, decision.version, d.version, real))) {
      d.print("not due: already_tried");
      return 3;
    }
    d.print(`version=${decision.version}`);
    return 0;
  }
  if (cmd === "report") {
    const { outcome, step } = o;
    if ((outcome !== "ok" && outcome !== "failed") || (step !== undefined && step !== "backup" && step !== "update")) {
      d.print(NIGHT_USAGE);
      return 2;
    }
    const run = await finishNightRun(d.sql, { outcome, step: (step as NightUpdateRun["step"]) ?? null, running: d.version, now: d.now ?? new Date() });
    if (!run) {
      d.print("no nightly update is waiting for its outcome");
      return 1;
    }
    // Only to the organisation of an installation of its own (the e-mails go to the owners and admins of all of them).
    const sent = (await mayTell()) ? await mailNightOutcome(d.sql, d.mailer, d.log, run, d.version) : 0;
    d.print(`recorded: ${run.outcome} (${run.from} to ${run.version}); e-mails sent: ${sent}`);
    return 0;
  }
  d.print(NIGHT_USAGE);
  return 2;
}
