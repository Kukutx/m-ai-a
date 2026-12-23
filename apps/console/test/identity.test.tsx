// @vitest-environment happy-dom
// Between two people on one tab: nothing of the first may show to the second, at any moment, and nothing of the
// first stays in memory. Two organisations, A and B, behind a mocked server; held answers come only when the test
// releases them.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, download, runOn, sessionId, signInCall } from "../src/session/api";
import { pagesOf, SessionProvider, useQueryKey, useSession } from "../src/session/session";
import { browser, json, ME, refusal, type Who } from "./browser";

interface Held {
  promise: Promise<unknown>;
  resolve: (body: unknown) => void;
}
const hold = (): Held => {
  let resolve!: (body: unknown) => void;
  const promise = new Promise<unknown>((r) => (resolve = r));
  return { promise, resolve };
};

/**
 * The mocked server (browser.ts). /org answers each person's organisation, when released if held; /usage/export
 * answers when the test releases it, and does not stop for an abort (the whole answer can be on its way before the
 * abort reaches it).
 */
function server(held: { org?: Partial<Record<Who, Held>>; file?: Held; late?: Held } = {}) {
  const org: Partial<Record<Who, AbortSignal | null>> = {};
  let file: AbortSignal | null = null;
  const b = browser(async (path, me, init) => {
    const who = (Object.keys(ME) as Who[]).find((w) => ME[w].id === me.id)!;
    if (path === "/v1/admin/org") {
      org[who] = init?.signal ?? null;
      const h = held.org?.[who];
      const body = h ? await h.promise : { name: `Organisation ${who}` };
      init?.signal?.throwIfAborted();
      return json(body);
    }
    if (path === "/v1/admin/late" && held.late) {
      await held.late.promise;
      return refusal(401, "session_ended");
    }
    if (path === "/auth/password" || path === "/auth/second-factor") return refusal(401, "sign_in_failed");
    if (path === "/auth/console-session/key") return json({ error: { code: "invalid_key", message: "This key is not valid." } }, 401);
    if (path.startsWith("/v1/admin/usage/export") && held.file) {
      file = init?.signal ?? null;
      const { status } = (await held.file.promise) as { status: number };
      if (status !== 200) return refusal(status, "session_ended");
      return new Response(`organisation,questions\nOrganisation ${who},3\n`, {
        status: 200,
        headers: { "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="usage.csv"' },
      });
    }
    return null;
  });
  return Object.assign(b, {
    org,
    file: () => file,
    /** The session of the browser's cookie ends on its own. */
    end: () => void b.over.add(b.cookie!.id),
    /** Someone signs in on the sign-in screens: the server puts the session in the cookie, its answer names it. */
    enter: (who: Who) => session.signedIn(b.signIn(who)),
  });
}

function Org() {
  const key = useQueryKey();
  const org = useQuery({ queryKey: key("org"), queryFn: ({ signal }) => api<{ name: string }>("/v1/admin/org", { signal }) });
  return <p>{org.data ? org.data.name : "Loading"}</p>;
}

let session: ReturnType<typeof useSession>;
function App() {
  session = useSession();
  return session.state.status === "signed-in" ? <Org /> : <p>Signed out</p>;
}

/** Renders the app (nobody signed in on this browser yet) and records every text it ever shows, not only the last. */
async function start() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <App />
      </SessionProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(session.state).toEqual({ status: "signed-out", ended: false }));
  const shown: string[] = [];
  const observer = new MutationObserver(() => shown.push(view.container.textContent ?? ""));
  observer.observe(view.container, { subtree: true, childList: true, characterData: true });
  return { client, shown, stop: () => observer.disconnect() };
}
const kept = (client: QueryClient) => JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data ?? null));
const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

/** B signs in with their organisation held, and B's screen is recorded from then on: it must never show A. */
async function secondPersonNeverSeesFirst(seen: ReturnType<typeof server>, shown: string[], b: Held, stop: () => void) {
  shown.length = 0;
  await act(() => seen.enter("B"));
  await settle();
  expect(screen.getByText("Loading")).toBeTruthy();
  await act(async () => b.resolve({ name: "Organisation B" }));
  await screen.findByText("Organisation B");
  stop();
  expect(shown.join("\n")).not.toContain("Organisation A");
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  runOn(null);
});

describe("between two people on one tab", () => {
  it("forgets the first person's answers at sign-out, and the second never sees them while their own are slow", async () => {
    const b = hold();
    const seen = server({ org: { B: b } });
    const { client, shown, stop } = await start();
    await act(() => seen.enter("A"));
    await screen.findByText("Organisation A");

    await act(() => session.signOut());
    expect(kept(client)).not.toContain("Organisation A");
    await secondPersonNeverSeesFirst(seen, shown, b, stop);
  });

  it("keeps the page under the sign-in when the session ends on its own; another person then starts afresh, never seeing the first", async () => {
    const b = hold();
    const seen = server({ org: { B: b } });
    const { client, shown, stop } = await start();
    await act(() => seen.enter("A"));
    await screen.findByText("Organisation A");

    seen.end();
    await act(() => client.refetchQueries());
    await settle();
    // The first person's own page stays as it was, under the sign-in (SignInAgain), what they typed included.
    expect(session.state).toEqual({ status: "signed-in", me: ME.A, expired: true });
    expect(screen.getByText("Organisation A")).toBeTruthy();
    await secondPersonNeverSeesFirst(seen, shown, b, stop);
    expect(kept(client)).not.toContain("Organisation A");
    expect(session.state).toEqual({ status: "signed-in", me: ME.B });
  });

  it("starts afresh when a colleague of the same organisation signs in where the session ended", async () => {
    const seen = server({});
    const { client } = await start();
    await act(() => seen.enter("A"));
    await screen.findByText("Organisation A");
    seen.end();
    await act(() => client.refetchQueries());
    await settle();

    await act(() => seen.enter("C"));
    await screen.findByText("Organisation C");
    expect(kept(client)).not.toContain("Organisation A");
    expect(session.state).toEqual({ status: "signed-in", me: ME.C });
  });

  it("starts afresh when the same person signs in again in another role: nothing read in the first one stays", async () => {
    const seen = server({});
    const { client } = await start();
    await act(() => seen.enter("A"));
    await screen.findByText("Organisation A");
    client.setQueryData(["tenant-a", "user:user-a", "people"], { name: "Read as an owner" });
    seen.end();
    await act(() => client.refetchQueries());
    await settle();
    expect(session.state).toMatchObject({ expired: true });

    await act(() => seen.enter("V"));
    await settle();
    expect(session.state).toEqual({ status: "signed-in", me: ME.V });
    expect(kept(client)).not.toContain("Read as an owner");
    // The pages are drawn afresh too (main.tsx keys them by this).
    expect(pagesOf(ME.V as never)).not.toBe(pagesOf(ME.A as never));
  });

  it("lets the same person go on where they were after signing in again, the page's data read again and never dropped", async () => {
    const seen = server({});
    const { client, shown, stop } = await start();
    await act(() => seen.enter("A"));
    await screen.findByText("Organisation A");
    seen.end();
    await act(() => client.refetchQueries());
    await settle();
    expect(session.state).toMatchObject({ expired: true });

    const before = seen.calls.length;
    shown.length = 0;
    await act(() => seen.enter("A"));
    await settle();
    stop();
    expect(session.state).toEqual({ status: "signed-in", me: ME.A });
    expect(screen.getByText("Organisation A")).toBeTruthy();
    expect(shown.join("\n")).not.toContain("Loading");
    expect(seen.paths().slice(before)).toContain("GET /v1/admin/org");
  });

  it("forgets what the memory still holds when someone signs in", async () => {
    const seen = server({});
    const { client } = await start();
    // However it got there (an answer from before, a page of the sign-in screens), it is not the next person's.
    client.setQueryData(["tenant-a", "user:user-a", "org"], { name: "Organisation A" });
    await act(() => seen.enter("B"));
    await screen.findByText("Organisation B");
    expect(kept(client)).not.toContain("Organisation A");
    expect(client.getQueryCache().getAll().map((q) => q.queryKey)).toEqual([["tenant-b", "user:user-b", "org"]]);
  });

  it("stops the first person's requests and drops an answer for them that arrives after the second has signed in", async () => {
    const a = hold();
    const b = hold();
    const seen = server({ org: { A: a, B: b } });
    const { client, shown, stop } = await start();
    await act(() => seen.enter("A"));
    await settle();
    expect(screen.getByText("Loading")).toBeTruthy();

    await act(() => session.signOut());
    expect(seen.org.A?.aborted).toBe(true);
    await act(() => seen.enter("B"));
    await settle();
    shown.length = 0;
    await act(async () => a.resolve({ name: "Organisation A" }));
    await settle();
    expect(screen.getByText("Loading")).toBeTruthy();
    await act(async () => b.resolve({ name: "Organisation B" }));
    await screen.findByText("Organisation B");
    stop();
    expect(shown.join("\n")).not.toContain("Organisation A");
    expect(client.getQueryCache().getAll().every((q) => q.queryKey[0] === "tenant-b")).toBe(true);
  });

  it.each([
    ["the file", 200],
    ["a refusal", 401],
  ])("never saves a file the first person asked for once they have gone, and %s arriving late leaves the second signed in", async (_, status) => {
    const file = hold();
    const seen = server({ file });
    const saved = vi.spyOn(URL, "createObjectURL");
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    await start();
    await act(() => seen.enter("A"));
    await screen.findByText("Organisation A");
    const exported = download("/v1/admin/usage/export?format=csv", "usage.csv").then(
      () => "saved",
      (err: Error) => err.name,
    );
    await settle();

    await act(() => session.signOut());
    expect(seen.file()?.aborted).toBe(true);
    await act(() => seen.enter("B"));
    await screen.findByText("Organisation B");
    await act(async () => file.resolve({ status }));
    expect(await exported).not.toBe("saved");
    await settle();
    expect(saved).not.toHaveBeenCalled();
    expect(clicked).not.toHaveBeenCalled();
    expect(session.state).toMatchObject({ status: "signed-in", me: { tenantId: "tenant-b" } });
  });

  it("takes a key refused at sign-in as a failed sign-in, not as an ended session", async () => {
    server({});
    const { client } = await start();
    client.setQueryData(["auth", "methods"], { keyFirst: true });
    await act(() => expect(signInCall("/auth/console-session/key", { key: "a mistyped key" }, new AbortController().signal)).rejects.toMatchObject({ status: 401 }));
    await settle();
    expect(session.state).toEqual({ status: "signed-out", ended: false });
    expect(sessionId()).toBeNull();
    // The sign-in screen keeps what it loaded, so it stays on the key and its error, without a reload.
    expect(client.getQueryData(["auth", "methods"])).toEqual({ keyFirst: true });
  });

  it("lets a refusal for an earlier sign-in end nothing, even when the same person signs in again", async () => {
    const late = hold();
    const seen = server({ late });
    await start();
    await act(() => seen.enter("A"));
    await screen.findByText("Organisation A");
    const refused = api("/v1/admin/late").catch((err: { status: number }) => err.status);
    await act(() => session.signOut());
    await act(() => seen.enter("A"));
    await act(async () => late.resolve(null));
    expect(await refused).toBe(401);
    await settle();
    expect(session.state).toMatchObject({ status: "signed-in", me: { tenantId: "tenant-a" } });
    expect(sessionId()).toBe(seen.cookie!.id);
  });

  it("takes a refused password or second-factor code as a failed sign-in, not as an ended session", async () => {
    server({});
    const { client } = await start();
    client.setQueryData(["auth", "methods"], { keyFirst: false });
    // The server answers a wrong password or code with 401 sign_in_failed, to someone not signed in.
    for (const path of ["/auth/password", "/auth/second-factor"])
      await act(() => expect(api(path, { method: "POST", body: { password: "wrong" } })).rejects.toMatchObject({ status: 401 }));
    await settle();
    expect(session.state).toEqual({ status: "signed-out", ended: false });
    expect(client.getQueryData(["auth", "methods"])).toEqual({ keyFirst: false });
  });

  it("keys every answer by the organisation and the person", async () => {
    const seen = server({});
    const { client } = await start();
    await act(() => seen.enter("A"));
    await screen.findByText("Organisation A");
    expect(client.getQueryCache().getAll().map((q) => q.queryKey.slice(0, 2))).toEqual([["tenant-a", "user:user-a"]]);
  });

  it("builds every key it gives the query client through useQueryKey", () => {
    // Keys written by hand: an option's `queryKey` not made by `key(…)`, a shorthand `{ queryKey }`, and the first
    // argument of every client call that takes a key or filters, unless it is `key(…)` or an object (whose
    // `queryKey` the first rule reads). The sign-in screens read only what anyone may see, before anyone signs in.
    const HAND_BUILT = [
      /\bqueryKey\s*:(?!\s*key\()[^,}\n]*/g,
      /[{,]\s*queryKey\s*(?=[,}])/g,
      /\.(?:getQueryData|setQueryData|getQueryState|getQueryDefaults|setQueryDefaults|getQueriesData|setQueriesData|invalidateQueries|refetchQueries|cancelQueries|removeQueries|resetQueries|isFetching|fetchQuery|prefetchQuery|ensureQueryData|fetchInfiniteQuery|prefetchInfiniteQuery|ensureInfiniteQueryData)\s*(?:<[^(]*>)?\(\s*(?![{)]|key\()[^,)\n]*/g,
    ];
    const SRC = join(import.meta.dirname, "..", "src");
    const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));
    const offenders = files(SRC)
      .filter((f) => /\.tsx?$/.test(f) && !/[\\/]signin[\\/]/.test(f))
      .flatMap((f) => {
        const text = readFileSync(f, "utf8");
        return HAND_BUILT.flatMap((rule) => [...text.matchAll(rule)].map((m) => `${f.slice(SRC.length)}: ${m[0].trim()}`));
      });
    expect(offenders).toEqual([]);
  });
});
