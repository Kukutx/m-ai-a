/**
 * Security notices to an organization's owners (1.0.54): an admin API key created or revoked, an owner added or
 * removed, single sign-on changed or removed, the sign-in policy changed. Every enabled owner gets one, the person who
 * made the change included, so an owner whose account was taken over learns it from the others' mailboxes too; an owner
 * who loses the role gets one as well. Sent after the answer, only with mail set up (SMTP_URL, MAIL_FROM), in the
 * installation's language, plain text like the console's other e-mails.
 *
 * Nothing a person typed goes into them except e-mail addresses: a key is named by its prefix and scopes, a provider by
 * its host, so a notice cannot carry someone else's words or links.
 *
 * The admin API's changes are seen by one middleware (securityNotices) from the route and its answer, as the audit trail
 * sees them, so the routes need no code of their own. Other callers (the platform API) call notifyOwners.
 */
import type { MiddlewareHandler } from "hono";
import type { SignInRules } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import type { AppEnv, Services } from "../http/env.js";
import { inBackground } from "../lib/background.js";
import { trySend } from "../lib/mail.js";
import { mailLanguage, type MailLanguage } from "./mailTexts.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export type SecurityNotice =
  | { kind: "key-created"; prefix: string; scopes: string[] }
  | { kind: "key-revoked"; prefix: string }
  | { kind: "owner-added"; email: string }
  | { kind: "owner-removed"; email: string; how: "demoted" | "disabled" | "removed" }
  | { kind: "sso-changed"; host: string; enabled: boolean }
  | { kind: "sso-removed" }
  | { kind: "sign-in-policy"; preset: string; rules: SignInRules };

/** Who made the change, as a notice names them: a person's e-mail, a key's prefix, or the platform operator. */
export type NoticeActor = { type: "user"; email: string } | { type: "api_key"; prefix: string } | { type: "operator"; name: string | null };

const when = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;

type Words = {
  by: (a: NoticeActor) => string;
  subject: Record<SecurityNotice["kind"], (org: string) => string>;
  body: (n: SecurityNotice) => string;
  footer: (org: string, by: string, at: Date) => string;
};

const SCOPE: Record<MailLanguage, Record<string, string>> = {
  en: { admin: "full admin access", mcp: "knowledge for AI tools (MCP)" },
  it: { admin: "accesso amministrativo completo", mcp: "conoscenza per strumenti IA (MCP)" },
  zh: { admin: "完整管理权限", mcp: "供 AI 工具使用的知识（MCP）" },
};
const scopesIn = (lang: MailLanguage, list: string[]) => list.map((x) => SCOPE[lang][x] ?? x).join(", ");

const W: Record<MailLanguage, Words> = {
  en: {
    by: (a) => (a.type === "user" ? a.email : a.type === "api_key" ? `an API key (${a.prefix}…)` : `the platform operator${a.name ? ` (${a.name})` : ""}`),
    subject: {
      "key-created": (o) => `New API key: ${o} console`,
      "key-revoked": (o) => `API key revoked: ${o} console`,
      "owner-added": (o) => `New owner: ${o} console`,
      "owner-removed": (o) => `An owner was removed: ${o} console`,
      "sso-changed": (o) => `Single sign-on changed: ${o} console`,
      "sso-removed": (o) => `Single sign-on removed: ${o} console`,
      "sign-in-policy": (o) => `Sign-in policy changed: ${o} console`,
    },
    body: (n) => {
      switch (n.kind) {
        case "key-created":
          return `An API key was created (${n.prefix}…) with: ${scopesIn("en", n.scopes)}. Whoever holds it can use the admin API with those rights until it is revoked.`;
        case "key-revoked":
          return `The API key ${n.prefix}… was revoked: it no longer works.`;
        case "owner-added":
          return `${n.email} is now an owner: they can change every setting, the people and the sign-in rules.`;
        case "owner-removed":
          return `${n.email} ${({ demoted: "is no longer an owner", disabled: "was deactivated", removed: "was removed" } as const)[n.how]}.`;
        case "sso-changed":
          return `The single sign-on settings changed. Provider: ${n.host}. Single sign-on is ${n.enabled ? "on" : "off"}.`;
        case "sso-removed":
          return "Single sign-on was removed. People who signed in with it can no longer do so; passwords and API keys keep working.";
        case "sign-in-policy":
          return `The sign-in policy is now ${({ standard: "Standard", strict: "Strict", custom: "Custom" } as Record<string, string>)[n.preset] ?? n.preset}: two-step verification for ${n.rules.secondFactor === "everyone" ? "everyone" : "owners and admins"} (${n.rules.graceDays} days to set it up), sessions of at most ${n.rules.sessionHours} hours, ${n.rules.idleMinutes > 0 ? `${n.rules.idleMinutes} minutes` : "no limit"} with no console open.`;
      }
    },
    footer: (o, by, at) => `Organization: ${o}\nBy: ${by}\nTime: ${when(at)}\n\nIf you did not expect this, check Team and sign-in and the audit log in the console now, and tell the other owners.`,
  },
  it: {
    by: (a) => (a.type === "user" ? a.email : a.type === "api_key" ? `una chiave API (${a.prefix}…)` : `l'operatore della piattaforma${a.name ? ` (${a.name})` : ""}`),
    subject: {
      "key-created": (o) => `Nuova chiave API: console di ${o}`,
      "key-revoked": (o) => `Chiave API revocata: console di ${o}`,
      "owner-added": (o) => `Nuovo proprietario: console di ${o}`,
      "owner-removed": (o) => `Un proprietario è stato rimosso: console di ${o}`,
      "sso-changed": (o) => `Single sign-on modificato: console di ${o}`,
      "sso-removed": (o) => `Single sign-on rimosso: console di ${o}`,
      "sign-in-policy": (o) => `Regole di accesso modificate: console di ${o}`,
    },
    body: (n) => {
      switch (n.kind) {
        case "key-created":
          return `È stata creata una chiave API (${n.prefix}…) con: ${scopesIn("it", n.scopes)}. Chi la possiede può usare l'API di amministrazione con questi permessi finché non viene revocata.`;
        case "key-revoked":
          return `La chiave API ${n.prefix}… è stata revocata: non funziona più.`;
        case "owner-added":
          return `${n.email} ora è proprietario: può cambiare ogni impostazione, le persone e le regole di accesso.`;
        case "owner-removed":
          return `${n.email} ${({ demoted: "non è più proprietario", disabled: "è stato disattivato", removed: "è stato rimosso" } as const)[n.how]}.`;
        case "sso-changed":
          return `Le impostazioni del single sign-on sono cambiate. Fornitore: ${n.host}. Il single sign-on è ${n.enabled ? "attivo" : "disattivato"}.`;
        case "sso-removed":
          return "Il single sign-on è stato rimosso. Chi accedeva con esso non può più farlo; password e chiavi API continuano a funzionare.";
        case "sign-in-policy":
          return `Le regole di accesso ora sono ${({ standard: "Standard", strict: "Rigoroso", custom: "Personalizzato" } as Record<string, string>)[n.preset] ?? n.preset}: verifica in due passaggi per ${n.rules.secondFactor === "everyone" ? "tutti" : "proprietari e amministratori"} (${n.rules.graceDays} giorni per configurarla), sessioni di al massimo ${n.rules.sessionHours} ore, ${n.rules.idleMinutes > 0 ? `${n.rules.idleMinutes} minuti` : "nessun limite"} senza console aperta.`;
      }
    },
    footer: (o, by, at) => `Organizzazione: ${o}\nDa: ${by}\nOra: ${when(at)}\n\nSe non te lo aspettavi, controlla subito Utenti e accesso e il registro attività nella console, e avvisa gli altri proprietari.`,
  },
  zh: {
    by: (a) => (a.type === "user" ? a.email : a.type === "api_key" ? `一个 API 密钥（${a.prefix}…）` : `平台运营方${a.name ? `（${a.name}）` : ""}`),
    subject: {
      "key-created": (o) => `新的 API 密钥：${o} 控制台`,
      "key-revoked": (o) => `API 密钥已撤销：${o} 控制台`,
      "owner-added": (o) => `新的所有者：${o} 控制台`,
      "owner-removed": (o) => `一位所有者已被移除：${o} 控制台`,
      "sso-changed": (o) => `单点登录已更改：${o} 控制台`,
      "sso-removed": (o) => `单点登录已移除：${o} 控制台`,
      "sign-in-policy": (o) => `登录规则已更改：${o} 控制台`,
    },
    body: (n) => {
      switch (n.kind) {
        case "key-created":
          return `已创建一个 API 密钥（${n.prefix}…），权限：${scopesIn("zh", n.scopes)}。持有它的人在其被撤销前都可以用这些权限使用管理 API。`;
        case "key-revoked":
          return `API 密钥 ${n.prefix}… 已被撤销，不再可用。`;
        case "owner-added":
          return `${n.email} 现在是所有者：可以更改所有设置、人员和登录规则。`;
        case "owner-removed":
          return `${n.email} ${({ demoted: "已不再是所有者", disabled: "已被停用", removed: "已被移除" } as const)[n.how]}。`;
        case "sso-changed":
          return `单点登录设置已更改。提供方：${n.host}。单点登录当前${n.enabled ? "已开启" : "已关闭"}。`;
        case "sso-removed":
          return "单点登录已被移除。通过它登录的人将无法再这样登录；密码和 API 密钥仍可使用。";
        case "sign-in-policy":
          return `登录规则现在是“${({ standard: "标准", strict: "严格", custom: "自定义" } as Record<string, string>)[n.preset] ?? n.preset}”：${n.rules.secondFactor === "everyone" ? "所有人" : "所有者和管理员"}需使用两步验证（${n.rules.graceDays} 天内完成设置），会话最长 ${n.rules.sessionHours} 小时，未打开控制台 ${n.rules.idleMinutes > 0 ? `${n.rules.idleMinutes} 分钟` : "不限"}后退出。`;
      }
    },
    footer: (o, by, at) => `组织：${o}\n操作者：${by}\n时间：${when(at)}\n\n如果这不在你的预期之内，请立即在控制台查看“用户与登录”和操作日志，并告知其他所有者。`,
  },
};

/** Subject and text of one notice. */
export function securityText(n: SecurityNotice, organisation: string, by: NoticeActor, at: Date, lang: MailLanguage = mailLanguage()): { subject: string; text: string } {
  const w = W[lang];
  return { subject: w.subject[n.kind](organisation), text: `${w.body(n)}\n\n${w.footer(organisation, w.by(by), at)}` };
}

/**
 * Sends a notice to every enabled owner of the organization (and to `also`, a person who just lost the owner role),
 * after the answer. Nothing without mail set up.
 */
export function notifyOwners(s: Pick<Services, "sql" | "mailer" | "log">, tenantId: string, notice: SecurityNotice, by: NoticeActor, also: string[] = []): void {
  if (!s.mailer.configured) return;
  const at = new Date();
  inBackground(s.log, `security notice ${notice.kind}`, async () => {
    const rows = await s.sql<{ email: string; name: string }[]>`
      SELECT u.email, t.name FROM tenants t LEFT JOIN console_users u ON u.tenant_id = t.id AND u.role = 'owner' AND NOT u.disabled
      WHERE t.id = ${tenantId}`;
    if (!rows.length) return;
    const organisation = rows[0]!.name;
    const to = [...new Set([...rows.map((r) => r.email).filter(Boolean), ...also].map((e) => e.toLowerCase()))];
    const text = securityText(notice, organisation, by, at);
    for (const address of to) await trySend(s.mailer, s.log, notice.kind, { to: address, ...text });
  });
}

// ---------------------------------------------------------------- the admin API's changes

/** The actor of an admin request as a notice names it. */
async function actorOf(sql: Tx, c: Parameters<MiddlewareHandler<AppEnv>>[0]): Promise<NoticeActor | null> {
  const a = c.get("actor");
  if (!a) return null;
  if (a.type === "user") return { type: "user", email: a.email ?? a.name ?? a.id };
  const [k] = await sql<{ prefix: string }[]>`SELECT prefix FROM admin_keys WHERE id = ${a.id}`;
  return { type: "api_key", prefix: k?.prefix ?? "?" };
}

/** Whether a person is an enabled owner, and their address. */
async function ownerState(sql: Tx, tenantId: string, userId: string): Promise<{ email: string; owner: boolean; disabled: boolean; role: string } | null> {
  const [u] = await sql<{ email: string; role: string; disabled: boolean }[]>`SELECT email, role, disabled FROM console_users WHERE tenant_id = ${tenantId} AND id = ${userId}`;
  return u ? { email: u.email, owner: u.role === "owner" && !u.disabled, disabled: u.disabled, role: u.role } : null;
}

/**
 * What decides who signs in with single sign-on: compared before and after a save (a save of the same values sends
 * nothing). The whole row but its bookkeeping times, so a setting added to the table later is watched too.
 */
async function ssoState(sql: Tx, tenantId: string): Promise<{ text: string; issuer: string; enabled: boolean } | null> {
  const [r] = await sql<{ enabled: boolean; issuer: string; allowed_domains: string[]; settings: unknown }[]>`
    SELECT enabled, issuer, allowed_domains,
      to_jsonb(s) - 'tenant_id' - 'updated_at' - 'passwords_off_at' - 'owner_signed_in_at' - 'allowed_domains' AS settings
    FROM sso_configs s WHERE tenant_id = ${tenantId}`;
  if (!r) return null;
  const text = JSON.stringify([r.settings, [...r.allowed_domains].sort()]);
  return { text, issuer: r.issuer, enabled: r.enabled };
}

const hostOf = (issuer: string): string => {
  try {
    return new URL(issuer).host;
  } catch {
    return "?";
  }
};

const USER = /^\/v1\/admin\/users\/([^/]+)$/;
const KEY = /^\/v1\/admin\/keys\/([^/]+)$/;

/**
 * The admin API's changes that send a notice, seen from the request and its answer (mount after admin
 * authentication). A failed or refused request sends nothing.
 */
export function securityNotices(s: Services): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const method = c.req.method;
    const path = c.req.path;
    const user = method === "PATCH" || method === "DELETE" ? USER.exec(path)?.[1] : undefined;
    const sso = path === "/v1/admin/sso" && (method === "PUT" || method === "DELETE");
    const watched = user !== undefined || sso || (path === "/v1/admin/keys" && method === "POST") || (method === "DELETE" && KEY.test(path)) || (path === "/v1/admin/users" && method === "POST");
    if (!watched || !s.mailer.configured) return next();
    const tenantId = c.get("tenantId");
    const before = user ? await ownerState(s.sql, tenantId, user) : null;
    const ssoBefore = sso ? await ssoState(s.sql, tenantId) : null;
    await next();
    const status = c.res.status;
    if (status < 200 || status >= 300) return;
    try {
      const by = await actorOf(s.sql, c);
      if (!by) return;
      const send = (n: SecurityNotice, also: string[] = []) => notifyOwners(s, tenantId, n, by, also);
      if (path === "/v1/admin/keys" && method === "POST") {
        const body = (await c.res.clone().json()) as { apiKey?: { prefix?: string; scopes?: string[] } };
        if (body.apiKey?.prefix) send({ kind: "key-created", prefix: body.apiKey.prefix, scopes: body.apiKey.scopes ?? [] });
      } else if (method === "DELETE" && KEY.test(path)) {
        const [k] = await s.sql<{ prefix: string }[]>`SELECT prefix FROM admin_keys WHERE tenant_id = ${tenantId} AND id = ${KEY.exec(path)![1]!}`;
        if (k) send({ kind: "key-revoked", prefix: k.prefix });
      } else if (path === "/v1/admin/users" && method === "POST") {
        const body = (await c.res.clone().json()) as { email?: string; role?: string; disabled?: boolean };
        if (body.role === "owner" && !body.disabled && body.email) send({ kind: "owner-added", email: body.email });
      } else if (user && before) {
        const after = method === "DELETE" ? null : await ownerState(s.sql, tenantId, user);
        if (!before.owner && after?.owner) send({ kind: "owner-added", email: after.email });
        else if (before.owner && !after?.owner) {
          const how = !after ? "removed" : after.disabled ? "disabled" : "demoted";
          send({ kind: "owner-removed", email: before.email, how }, [before.email]);
        }
      } else if (sso) {
        const now = await ssoState(s.sql, tenantId);
        if (method === "DELETE" && ssoBefore && !now) send({ kind: "sso-removed" });
        else if (method === "PUT" && now && now.text !== ssoBefore?.text) send({ kind: "sso-changed", host: hostOf(now.issuer), enabled: now.enabled });
      }
    } catch (err) {
      // The change is made; a notice that cannot be prepared is logged, never turned into an error answer.
      s.log.error({ err, requestId: c.get("requestId") }, "security notice failed");
    }
  };
}
