/**
 * Requests as the new console sends them with its session in the browser's cookie (ADR 0008), against a consoleApp on
 * its https address: the cookie, the console header, the session's public id, a page of the same origin.
 */
import type { PlatformRole } from "@m-ai-a/protocol";
import { Secret, TOTP } from "otpauth";
import { newTotpSecret } from "../../src/auth/totp.js";
import { encrypt } from "../../src/lib/crypto.js";
import { createOperator } from "../../src/platform/operators.js";
import { ORIGIN, type ConsoleApp } from "./consoleApp.js";

export const COOKIE_NAME = "__Host-ga_console";
export const PW = "a quiet bookshelf in the corner";

export type Res = { status: number; body: any; headers: Headers };

export const parse = async (r: Response): Promise<Res> => {
  const text = await r.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: r.status, body, headers: r.headers };
};

/** A current code of an authenticator app with this secret. */
export const codeOf = (secret: string, at = Date.now()) =>
  new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret.replace(/\s/g, "")) }).generate({ timestamp: at });

/** The session token a Set-Cookie answer carries. */
export const cookieOf = (r: Res): string | null => /__Host-ga_console=(ga_cc_[\w-]+)/.exec(r.headers.get("set-cookie") ?? "")?.[1] ?? null;

/** A signed-in tab: its cookie and its session's public id. */
export interface Tab {
  cookie: string;
  id: string;
}

/** Someone who signs in with the password PW, and with codes of this secret when they have an authenticator app. */
export interface Someone {
  id: string;
  email: string;
  secret: string | null;
}

export function cookieClient(t: ConsoleApp) {
  let n = 0;
  const ip = () => `10.41.${Math.floor(++n / 250)}.${(n % 250) + 1}`;

  /** A request as the console's page sends it; `h` overrides or removes (null) headers. */
  const page = (cookie: string | null, method: string, path: string, o: { id?: string | null; body?: unknown; h?: Record<string, string | null> } = {}) => {
    const headers: Record<string, string> = { "x-forwarded-for": ip(), "x-m-ai-a-console": "1", "sec-fetch-site": "same-origin", "user-agent": "vitest" };
    if (cookie !== null) headers.cookie = `${COOKIE_NAME}=${cookie}`;
    if (o.id) headers["x-m-ai-a-session"] = o.id;
    if (method !== "GET") headers.origin = ORIGIN;
    if (o.body !== undefined) headers["content-type"] = "application/json";
    for (const [k, v] of Object.entries(o.h ?? {})) {
      if (v === null) delete headers[k];
      else headers[k] = v;
    }
    return t.app.request(path, { method, headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined }).then(parse);
  };

  const admin = (tab: Tab, method: string, path: string, body?: unknown) => page(tab.cookie, method, `/v1/admin${path}`, { id: tab.id, body });
  const confirm = (tab: Tab, input: Record<string, unknown>) => admin(tab, "POST", "/session/confirm", input);

  const started = (r: Res): Tab => {
    if (r.status !== 200) throw new Error(`no session: ${r.status} ${JSON.stringify(r.body)}`);
    return { cookie: cookieOf(r)!, id: r.body.session.id };
  };
  /** A key's session in the cookie. */
  const keyTab = async (key = t.adminKey): Promise<Tab> => started(await page(null, "POST", "/auth/console-session/key", { body: { key } }));
  /** A classic (bearer) session handed over into the cookie. */
  const handedOver = async (bearer: string): Promise<Tab> =>
    started(await page(null, "POST", "/auth/console-session/handover", { body: {}, h: { authorization: `Bearer ${bearer}` } }));

  /** A person with a password, signed in with it (owners and admins set up an authenticator app on the way). */
  async function person(role: "owner" | "admin" | "editor" | "viewer", o: { totp?: boolean } = {}) {
    const u = await t.user(role);
    await t.sql`UPDATE console_users SET password_hash = ${await t.passwords.hash(PW)} WHERE id = ${u.id}`;
    const step = (await t.auth("/auth/password", { email: u.email, password: PW }, { ip: ip() })).body;
    if (step.next === "setup") {
      const setup = (await t.auth("/auth/setup/totp", { pending: step.pending }, { ip: ip() })).body;
      const done = await t.auth("/auth/setup/totp/confirm", { pending: step.pending, code: codeOf(setup.secret) }, { ip: ip() });
      if (done.body.next !== "done") throw new Error(JSON.stringify(done.body));
      // The step just used for the set-up cannot be used again: the tests' next code is from the step before.
      await t.sql`UPDATE console_users SET totp_last_step = totp_last_step - 1 WHERE id = ${u.id}`;
      return { ...u, bearer: done.body.token as string, secret: setup.secret as string };
    }
    if (step.next !== "done") throw new Error(JSON.stringify(step));
    if (!o.totp) return { ...u, bearer: step.token as string, secret: null };
    const setup = (await t.call(step.token, "POST", "/me/totp", { current: PW })).body;
    const added = await t.call(step.token, "POST", "/me/totp/confirm", { code: codeOf(setup.secret) });
    if (added.status !== 200) throw new Error(JSON.stringify(added.body));
    await t.sql`UPDATE console_users SET totp_last_step = totp_last_step - 1 WHERE id = ${u.id}`;
    return { ...u, bearer: step.token as string, secret: setup.secret as string };
  }

  /** A code not used yet: each test step is a fresh time step (the account's last used step moves back). */
  const freshCode = async (userId: string, secret: string) => {
    await t.sql`UPDATE console_users SET totp_last_step = totp_last_step - 1 WHERE id = ${userId}`;
    return codeOf(secret);
  };

  /** An operator of the provider's organization, with a password and an authenticator app. */
  async function operator(platformId: string, role: PlatformRole = "operations"): Promise<{ id: string; email: string; secret: string }> {
    const email = `op-${ip().replaceAll(".", "-")}@provider.example.org`;
    const op = await t.sql.begin((tx) => createOperator(tx, platformId, { email, name: `Operator ${n}`, role }));
    const secret = newTotpSecret();
    await t.sql`
      UPDATE console_users SET password_hash = ${await t.passwords.hash(PW)}, totp_secret_enc = ${encrypt(t.s.secretsKey, secret)}, totp_confirmed_at = now()
      WHERE id = ${op.id}`;
    return { id: op.id, email, secret };
  }

  /** The new console's sign-in with the password (and a code): its last answer. `cookie`: one the browser already holds. */
  const signInAnswer = async (who: Someone, cookie: string | null = null): Promise<Res> => {
    const first = await page(cookie, "POST", "/auth/password", { body: { email: who.email, password: PW } });
    if (first.body?.next !== "second-factor") return first;
    return page(cookie, "POST", "/auth/second-factor", { body: { pending: first.body.pending, code: await freshCode(who.id, who.secret!) } });
  };
  const signIn = async (who: Someone, cookie: string | null = null): Promise<Tab> => started(await signInAnswer(who, cookie));

  return { ip, page, admin, confirm, keyTab, handedOver, person, freshCode, operator, signInAnswer, signIn };
}
