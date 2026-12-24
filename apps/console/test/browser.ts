/**
 * A browser with the console's session in its cookie, and the server behind it (fetch stubbed): the cookie is the
 * browser's, so every tab of a test shares it, and each call is answered by the session it names, as the server does
 * (apps/server/src/http/consoleSession.ts): none or an ended one 401, another one 409 with who is there now.
 */
import type { ConsoleSessionInfo } from "@m-ai-a/protocol";
import { vi } from "vitest";

export interface Person {
  type: "user" | "operator" | "support";
  id: string;
  name: string;
  email: string;
  role: string;
  permissions: readonly string[];
  tenantId: string;
  brand: object;
}

export const ME = {
  A: { type: "user", id: "user-a", name: "Anna (Org A)", email: "anna@a.example", role: "owner", permissions: [], tenantId: "tenant-a", brand: {} },
  /** Anna again, in another role. */
  V: { type: "user", id: "user-a", name: "Anna (Org A)", email: "anna@a.example", role: "viewer", permissions: [], tenantId: "tenant-a", brand: {} },
  B: { type: "user", id: "user-b", name: "Bruno (Org B)", email: "bruno@b.example", role: "admin", permissions: [], tenantId: "tenant-b", brand: {} },
  C: { type: "user", id: "user-c", name: "Carla (Org A)", email: "carla@a.example", role: "admin", permissions: [], tenantId: "tenant-a", brand: {} },
  O: { type: "operator", id: "user-o", name: "Olga (provider)", email: "olga@provider.example", role: "viewer", permissions: [], tenantId: "tenant-p", brand: {} },
} as const satisfies Record<string, Person>;
export type Who = keyof typeof ME;

/** The support session's name in the tests, and who its tab is. */
export const SUPPORT = "sps_01ARZ3NDEKTSV4RRFFQ69G5FAV";
export const INSIDE: Person = { type: "support", id: "user-o", name: "Olga (provider)", email: "", role: "viewer", permissions: [], tenantId: "tenant-a", brand: {} };

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
export const refusal = (status: number, reason: string, details: object = {}) => json({ error: { code: "x", message: "x", details: { reason, ...details } } }, status);

export interface Call {
  path: string;
  method: string;
  session: string | undefined;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}

interface Cookie {
  who: Who;
  id: string;
}
export interface Browser {
  calls: Call[];
  /** The browser's cookie: who, and their session's public id. */
  cookie: Cookie | null;
  /** Sessions that ended on their own (expired, revoked): the cookie may still be there. */
  over: Set<string>;
  /** The support session opened from the cookie of this id. */
  support: { of: string } | null;
  /** The server does not answer at all. */
  offline: boolean;
  info: (c?: Cookie | null) => ConsoleSessionInfo;
  /** The server signs someone in: the browser's cookie is theirs from now on, and what came before is over; the same person's support session goes on beside it. */
  signIn: (who: Who) => ConsoleSessionInfo;
  paths: () => string[];
}

type Answers = (path: string, who: Person, init: RequestInit | undefined) => Response | null | Promise<Response | null>;

export function browser(answers: Answers = () => null): Browser {
  let made = 0;
  const calls: Call[] = [];
  const b: Browser = {
    calls,
    cookie: null,
    over: new Set(),
    support: null,
    offline: false,
    info: (c = b.cookie) => {
      const me = ME[c!.who];
      return {
        id: c!.id, expiresAt: "2099-01-01T00:00:00.000Z", idleMinutes: 60, method: "password", factor: null, tenantId: me.tenantId, confirmWith: ["password"],
        actor: { type: "user", id: me.id, name: me.name, email: me.email, role: me.role },
      };
    },
    signIn: (who) => {
      const before = b.cookie;
      const inside = before?.who === who && !b.over.has(before.id) && b.support?.of === before.id;
      if (before) b.over.add(before.id);
      b.cookie = { who, id: `ses_${who}${++made}` };
      if (inside) b.support = { of: b.cookie.id };
      return b.info();
    },
    paths: () => calls.map((c) => `${c.method} ${c.path}`),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const path = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const named = headers["X-M-AI-A-Session"];
      calls.push({ path, method: init?.method ?? "GET", session: named, headers, body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
      if (b.offline) throw new TypeError("Failed to fetch");
      const live = b.cookie && !b.over.has(b.cookie.id) ? b.cookie : null;
      if (path === "/auth/console-session") return json({ session: live ? b.info(live) : null });
      if (!path.startsWith("/v1/")) return (await answers(path, ME.A, init)) ?? refusal(404, "not_found");
      if (!live) return refusal(401, "session_ended");
      let who: Person = ME[live.who];
      const inside = named?.startsWith("sps_") ?? false;
      if (inside) {
        if (named !== SUPPORT || b.support?.of !== live.id) return refusal(401, "support_ended");
        who = INSIDE;
      } else if (named !== live.id) return refusal(409, "session_changed", { session: b.info(live) });
      if (path === "/v1/admin/me") return json(who);
      if (path === "/v1/admin/session/keep-alive") return new Response(null, { status: 204 });
      if (path === "/v1/admin/logout") {
        if (inside) b.support = null;
        else if (headers["X-M-AI-A-Keep-Cookie"] === "1") b.over.add(live.id);
        else b.cookie = null;
        return new Response(null, { status: 204 });
      }
      return (await answers(path, who, init)) ?? refusal(404, "not_found");
    }),
  );
  return b;
}
