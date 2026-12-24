/**
 * The second factor of a password sign-in (codes, setup) and the person's own account (My account), plus
 * an owner's or admin's reset of someone's second factor. The /auth routes take the JSON-only and
 * same-origin rules of routes/signIn.ts (registered before these).
 */
import type { Context, Hono } from "hono";
import { type ConfirmProof, MySecurity, PasskeyAdd, PasskeyRename, PasskeySetup, PasskeySignIn, SecondFactorCode, SetupPending, SignInStep, StepUpInput, TotpConfirm, TotpSetup, PasswordChange, RecoveryCodes, WebAuthnJSON } from "@m-ai-a/protocol";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { secondFactors } from "../../auth/console.js";
import { passwordRule } from "../../auth/password.js";
import { SecondFactors } from "../../auth/secondFactor.js";
import { requestMeta, secondFactorRequired, type AccountRow } from "../../auth/signIn.js";
import { sha256 } from "../../lib/crypto.js";
import { badRequest, conflictBecause, notFound } from "../../lib/errors.js";
import { organizationForPeople } from "../../lib/firstRunOrganization.js";
import { iso, isoOrNull } from "../../lib/time.js";
import { confirmWith } from "../consoleSession.js";
import { actorName, param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import { manageable, signInResetAllowed } from "./accounts.js";
import { answerStep, NEW_CONSOLE, passwordsOff, signIns, signInMeta } from "./signIn.js";

const TAG = "Console sign-in";
const ME = "Admin: my account";

const factorsOf = new WeakMap<Services, SecondFactors>();
export const secondFactorService = (s: Services): SecondFactors => {
  let x = factorsOf.get(s);
  if (!x) factorsOf.set(s, (x = new SecondFactors(s, signIns(s))));
  return x;
};

export function secondFactorRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const accounts = signIns(s);
  const factors = secondFactorService(s);

  // ------------------------------------------------------------------ at sign-in
  route(app, {
      method: "post", path: "/auth/second-factor", tag: TAG, summary: "Finish a password sign-in with a code",
      description:
        "`code`: 6 digits from the authenticator app, or a recovery code (`xxxx-xxxx-xxxx`, used up). `401 code_wrong`; after 5 wrong codes, " +
        "or 5 minutes, `410 pending_expired` (sign in again). `429 held` with Retry-After after too many wrong codes from this address. " + NEW_CONSOLE,
      auth: "none", body: SecondFactorCode, response: { status: 200, schema: SignInStep },
    },
    (c, { body }) => answerStep(c, s.cfg, (meta) => factors.secondFactor(body.pending, body.code, meta)));

  route(app, {
      method: "post", path: "/auth/setup/totp", tag: TAG, summary: "Start setting up an authenticator app at sign-in",
      description: "For a `setup` sign-in. Returns the secret (for typing), its `otpauth://` address and a QR code (SVG data URL); confirm with one code.",
      auth: "none", body: SetupPending, response: { status: 200, schema: TotpSetup },
    },
    async (c, { body }) => c.json(await factors.setupTotp(body.pending, signInMeta(c, s.cfg))));

  route(app, {
      method: "post", path: "/auth/setup/totp/confirm", tag: TAG, summary: "Confirm the authenticator app and finish signing in",
      description: "Answers `next: done` with a session and `recoveryCodes` (shown once).",
      auth: "none", body: TotpConfirm.extend({ pending: SetupPending.shape.pending }), response: { status: 200, schema: SignInStep },
    },
    (c, { body }) => answerStep(c, s.cfg, (meta) => factors.confirmSetupTotp(body.pending, body.code, meta)));

  route(app, {
      method: "post", path: "/auth/setup/postpone", tag: TAG, summary: "Set up the second factor later",
      description: "Only for a sign-in with `postponable: true` (an owner or admin promoted less than 7 days ago); `403 not_postponable` otherwise.",
      auth: "none", body: SetupPending, response: { status: 200, schema: SignInStep },
    },
    (c, { body }) => answerStep(c, s.cfg, (meta) => factors.postpone(body.pending, meta)));

  route(app, {
      method: "post", path: "/auth/passkey/options", tag: TAG, summary: "A challenge for signing in with a passkey",
      description: "For a `second-factor` sign-in whose `methods` include `passkey`. Pass the answer to the browser's WebAuthn API (`navigator.credentials.get`).",
      auth: "none", body: SetupPending, response: { status: 200, schema: WebAuthnJSON },
    },
    async (c, { body }) => c.json(await factors.passkeyOptions(body.pending, signInMeta(c, s.cfg))));

  route(app, {
      method: "post", path: "/auth/passkey", tag: TAG, summary: "Finish a password sign-in with a passkey",
      description: "`response`: the browser's answer as JSON. Each challenge works once. Counts like a code (`401 code_wrong`, `410 pending_expired`, `429 held`).",
      auth: "none", body: PasskeySignIn, response: { status: 200, schema: SignInStep },
    },
    (c, { body }) => answerStep(c, s.cfg, (meta) => factors.passkeySignIn(body.pending, body.response as unknown as AuthenticationResponseJSON, meta)));

  route(app, {
      method: "post", path: "/auth/setup/passkey/options", tag: TAG, summary: "Start setting up a passkey at sign-in",
      description: "For a `setup` sign-in. Pass the answer to `navigator.credentials.create`.",
      auth: "none", body: SetupPending, response: { status: 200, schema: WebAuthnJSON },
    },
    async (c, { body }) => c.json(await factors.setupPasskeyOptions(body.pending, signInMeta(c, s.cfg))));

  route(app, {
      method: "post", path: "/auth/setup/passkey", tag: TAG, summary: "Add the passkey and finish signing in",
      description: "Answers `next: done` with a session and `recoveryCodes` (shown once).",
      auth: "none", body: PasskeySetup, response: { status: 200, schema: SignInStep },
    },
    (c, { body }) => answerStep(c, s.cfg, (meta) => factors.setupPasskey(body.pending, body.response as unknown as RegistrationResponseJSON, body.name, meta)));

  // ------------------------------------------------------------------ My account
  /** The signed-in person's account; admin keys have none. */
  const me = async (c: Context<AppEnv>): Promise<AccountRow> => {
    const actor = c.get("actor");
    if (actor.type !== "user") throw badRequest("an admin key has no account of its own: sign in to the console as a person", { reason: "not_a_user" });
    const account = await accounts.account(actor.id);
    if (!account) throw badRequest("no such console user", { reason: "not_a_user" });
    return account;
  };
  /** On a session in the browser's cookie, the proofs this person's step-ups may use (ADR 0008); none in Authorization. */
  const strict = (c: Context<AppEnv>, a: AccountRow): { proofs?: ConfirmProof[] } => {
    const session = c.get("cookieSession");
    return session ? { proofs: confirmWith(session, a) } : {};
  };

  /** Changes to passwords and factors are for people who sign in with a password here. */
  const withPassword = async (c: Context<AppEnv>): Promise<AccountRow> => {
    const account = await me(c);
    if (!account.password_hash) throw conflictBecause("your organization's sign-in service handles your password and second factor", "no_password");
    if (!account.local_passwords) throw passwordsOff();
    return account;
  };

  route(app, {
      method: "get", path: "/v1/admin/me/security", tag: ME, summary: "How I sign in: password, second factors, recovery codes, sessions",
      auth: "admin", response: { status: 200, schema: MySecurity },
    },
    async (c) => {
      const a = await me(c);
      const idle = s.cfg.CONSOLE_IDLE_MINUTES;
      const sessions = await sql<{ token_hash: Buffer; method: string; factor: string | null; created_at: Date; last_seen_at: Date; ip: string | null; user_agent: string | null; public_id: string | null; carrier: string }[]>`
        SELECT token_hash, method, factor, created_at, last_seen_at, ip, user_agent, public_id, carrier FROM console_sessions
        WHERE user_id = ${a.id} AND expires_at > now()
          AND (carrier = 'bearer' OR ${idle} = 0 OR last_seen_at > now() - make_interval(mins => ${idle}))
        ORDER BY created_at DESC`;
      const current = c.get("consoleToken");
      const currentHash = current ? sha256(current) : null;
      const body: MySecurity = {
        password: a.password_hash !== null,
        passwordChangedAt: isoOrNull(a.password_changed_at),
        sso: a.oidc_subject !== null,
        localPasswords: a.local_passwords,
        secondFactorRequired: a.password_hash !== null && secondFactorRequired(a),
        secondFactorDueAt: isoOrNull(a.second_factor_due_at),
        totp: a.totp_secret_enc ? { confirmedAt: isoOrNull(a.totp_confirmed_at) } : null,
        secondFactors: secondFactors(a),
        passkeys: await factors.passkeyList(a.id),
        recoveryCodesLeft: await factors.codesLeft(sql, a.id),
        sessions: sessions.map((x) => ({
          method: x.method as "sso" | "password",
          factor: (x.factor ?? null) as "totp" | "passkey" | "recovery" | null,
          createdAt: iso(x.created_at),
          lastSeenAt: iso(x.last_seen_at),
          ip: x.ip,
          userAgent: x.user_agent,
          current: currentHash !== null && x.token_hash.equals(currentHash),
          ...(x.public_id ? { id: x.public_id } : {}),
          ...(x.carrier === "cookie" ? { browser: true } : {}),
        })),
      };
      return c.json(body);
    });

  route(app, {
      method: "put", path: "/v1/admin/me/password", tag: ME, summary: "Change my password",
      description:
        "With the current password. Ends my other sessions; the current one stays. `403 step_up` for a wrong current password. " +
        "On a session in the browser's cookie, a person with an authenticator app also sends `code`.",
      auth: "admin", body: PasswordChange, response: { status: 204 }, confirm: { action: "me.password", when: "in-body" },
    },
    async (c, { body }) => {
      const a = await withPassword(c);
      const organisation = await organizationForPeople(s.sql, { id: a.tenant_id, name: a.tenant_name });
      await factors.changePassword(a, body.current, body.password, c.get("consoleToken"), requestMeta(c), (p) => passwordRule(p, { email: a.email, organisation }), {
        code: body.code,
        ...strict(c, a),
      });
      return c.body(null, 204);
    });

  route(app, {
      method: "post", path: "/v1/admin/me/totp", tag: ME, summary: "Start adding an authenticator app",
      description: "With `current` (password) or `code` (from an authenticator app already set up). The one that works now stays until a code confirms the new one.",
      auth: "admin", body: StepUpInput, response: { status: 200, schema: TotpSetup }, confirm: { action: "me.totp", when: "in-body" },
    },
    async (c, { body }) => {
      const a = await withPassword(c);
      return c.json(await factors.addTotp(a, { ...body, ...strict(c, a) }, requestMeta(c)));
    });

  route(app, {
      method: "post", path: "/v1/admin/me/totp/confirm", tag: ME, summary: "Confirm the new authenticator app",
      description: "Ends my other sessions. `recoveryCodes` come back (once) when I had none left. A wrong code: `401 code_wrong` with `checksLeft`, my checks left before `429 code_limit`.",
      auth: "admin", body: TotpConfirm, response: { status: 200, schema: z.object({ recoveryCodes: z.array(z.string()).optional() }) },
    },
    async (c, { body }) => c.json(await factors.confirmAddTotp(await withPassword(c), body.code, c.get("consoleToken"))));

  route(app, {
      method: "delete", path: "/v1/admin/me/totp", tag: ME, summary: "Remove my authenticator app",
      description: "With `current` or `code`. Owners and admins cannot remove their last second factor (`409 second_factor_required`). Ends my other sessions.",
      auth: "admin", body: StepUpInput, response: { status: 204 }, confirm: { action: "me.totp", when: "in-body" },
    },
    async (c, { body }) => {
      const a = await withPassword(c);
      await factors.removeTotp(a, { ...body, ...strict(c, a) }, c.get("consoleToken"), requestMeta(c));
      return c.body(null, 204);
    });

  route(app, {
      method: "post", path: "/v1/admin/me/recovery-codes", tag: ME, summary: "Make a new set of recovery codes",
      description: "With `current` or `code`. The old set stops working; the new codes are shown once.",
      auth: "admin", body: StepUpInput, response: { status: 200, schema: RecoveryCodes }, confirm: { action: "me.recovery-codes", when: "in-body" },
    },
    async (c, { body }) => {
      const a = await withPassword(c);
      return c.json({ codes: await factors.newRecoveryCodes(a, { ...body, ...strict(c, a) }, requestMeta(c)) });
    });

  route(app, {
      method: "post", path: "/v1/admin/me/passkeys/options", tag: ME, summary: "Start adding a passkey",
      description: "With `current` (password) or `code`. The challenge belongs to this session and lasts 5 minutes.",
      auth: "admin", body: StepUpInput, response: { status: 200, schema: WebAuthnJSON }, confirm: { action: "me.passkeys", when: "in-body" },
    },
    async (c, { body }) => {
      const a = await withPassword(c);
      return c.json(await factors.addPasskeyOptions(a, { ...body, ...strict(c, a) }, c.get("consoleToken"), requestMeta(c)));
    });

  route(app, {
      method: "post", path: "/v1/admin/me/passkeys", tag: ME, summary: "Add the passkey",
      description: "Ends my other sessions. `recoveryCodes` come back (once) when I had none left.",
      auth: "admin", body: PasskeyAdd, response: { status: 200, schema: z.object({ recoveryCodes: z.array(z.string()).optional() }) },
    },
    async (c, { body }) => c.json(await factors.addPasskey(await withPassword(c), body.response as unknown as RegistrationResponseJSON, body.name, c.get("consoleToken"))));

  route(app, {
      method: "patch", path: "/v1/admin/me/passkeys/{id}", tag: ME, summary: "Rename one of my passkeys",
      auth: "admin", body: PasskeyRename, response: { status: 204 },
    },
    async (c, { body }) => {
      if (!(await factors.renamePasskey(await withPassword(c), param(c, "id"), body.name))) throw notFound("passkey");
      return c.body(null, 204);
    });

  route(app, {
      method: "delete", path: "/v1/admin/me/passkeys/{id}", tag: ME, summary: "Remove one of my passkeys",
      description: "With `current` or `code`. Owners and admins cannot remove their last second factor (`409 second_factor_required`). Ends my other sessions.",
      auth: "admin", body: StepUpInput, response: { status: 204 }, confirm: { action: "me.passkeys", when: "in-body" },
    },
    async (c, { body }) => {
      const a = await withPassword(c);
      if (!(await factors.removePasskey(a, param(c, "id"), { ...body, ...strict(c, a) }, c.get("consoleToken"), requestMeta(c)))) throw notFound("passkey");
      return c.body(null, 204);
    });

  route(app, {
      method: "delete", path: "/v1/admin/me/sessions", tag: ME, summary: "Sign out my other sessions",
      auth: "admin", response: { status: 200, schema: z.object({ ended: z.number().int() }) },
    },
    async (c) => {
      const a = await me(c);
      return c.json({ ended: await factors.endOtherSessions(sql, a.id, c.get("consoleToken")) });
    });

  // ------------------------------------------------------------------ for owners and admins
  route(app, {
      method: "delete", path: "/v1/admin/users/{id}/second-factors", tag: "Admin: team", summary: "Reset a person's second factor", confirm: { action: "users.second-factor-reset", when: "always" },
      description:
        "Removes their authenticator app, passkeys and recovery codes, and ends their sessions. Owners and admins set one up again at their next " +
        "sign-in, without postponing. Not for yourself (use My account). For an owner or admin, only owners reset it (`403 owner_only`, action `users.sign-in-reset`).",
      auth: "admin", response: { status: 204 },
    },
    async (c) => {
      const u = await manageable(c, sql);
      const allowed = signInResetAllowed(c);
      allowed(u.role);
      await factors.resetFor((await accounts.account(u.id))!, actorName(c) ?? "an administrator", allowed);
      return c.body(null, 204);
    });
}
