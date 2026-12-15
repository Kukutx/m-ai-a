// @vitest-environment happy-dom
// Between two people on one tab: nothing of the first may show to the second, at any moment, and nothing of the
// first stays in memory. Two organisations, A and B, behind a mocked server; B's answers come only when the test
// releases them.
import { act, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, bridgeSignOut } from "../src/session/api";
import { SessionProvider, useQueryKey, useSession } from "../src/session/session";

interface Held {
  promise: Promise<unknown>;
  resolve: (body: unknown) => void;
}
const hold = (): Held => {
  let resolve!: (body: unknown) => void;
  const promise = new Promise<unknown>((r) => (resolve = r));
  return { promise, resolve };
};

const ME = {
  A: { type: "user", id: "user-a", name: "Anna (Org A)", email: "anna@a.example", role: "owner", permissions: [], tenantId: "tenant-a", brand: {} },
  B: { type: "user", id: "user-b", name: "Bruno (Org B)", email: "bruno@b.example", role: "admin", permissions: [], tenantId: "tenant-b", brand: {} },
} as const;

/** The mocked server: /me and /logout answer at once; /org answers each credential's organisation when released. */
function server(release: Partial<Record<"A" | "B", Held>>) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    const who = String((init?.headers as Record<string, string>)?.Authorization ?? "").replace("Bearer ", "") as "A" | "B";
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    if (path === "/v1/admin/me") return json(ME[who]);
    if (path === "/v1/admin/logout") return new Response(null, { status: 204 });
    if (path === "/v1/admin/org") {
      const held = release[who];
      const body = held ? await held.promise : { name: `Organisation ${who}` };
      init?.signal?.throwIfAborted();
      return json(body);
    }
    return new Response(null, { status: 404 });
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

/** Renders the app and records every text it ever shows, not only the last. */
function start() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <App />
      </SessionProvider>
    </QueryClientProvider>,
  );
  const shown: string[] = [];
  const observer = new MutationObserver(() => shown.push(view.container.textContent ?? ""));
  observer.observe(view.container, { subtree: true, childList: true, characterData: true });
  return { client, shown, stop: () => observer.disconnect() };
}
const kept = (client: QueryClient) => JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data ?? null));
const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

afterEach(() => {
  vi.restoreAllMocks();
  bridgeSignOut();
});

describe("between two people on one tab", () => {
  it("forgets the first person's answers at sign-out, and the second never sees them while their own are slow", async () => {
    const b = hold();
    server({ B: b });
    const { client, shown, stop } = start();
    await act(() => session.signedIn("A"));
    await screen.findByText("Organisation A");

    await act(() => session.signOut());
    expect(kept(client)).not.toContain("Organisation A");

    shown.length = 0;
    await act(() => session.signedIn("B"));
    await settle();
    expect(screen.getByText("Loading")).toBeTruthy();
    await act(async () => b.resolve({ name: "Organisation B" }));
    await screen.findByText("Organisation B");
    stop();
    expect(shown.join("\n")).not.toContain("Organisation A");
  });

  it("drops an answer for the first person that arrives after the second has signed in", async () => {
    const a = hold();
    const b = hold();
    server({ A: a, B: b });
    const { client, shown, stop } = start();
    await act(() => session.signedIn("A"));
    await settle();
    expect(screen.getByText("Loading")).toBeTruthy();

    await act(() => session.signOut());
    await act(() => session.signedIn("B"));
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

  it("keys every answer by the organisation and the person", async () => {
    server({});
    const { client } = start();
    await act(() => session.signedIn("A"));
    await screen.findByText("Organisation A");
    expect(client.getQueryCache().getAll().map((q) => q.queryKey.slice(0, 2))).toEqual([["tenant-a", "user:user-a"]]);
  });

  it("builds every page's query key through useQueryKey", () => {
    // The sign-in screens read only what anyone may see (the brand, the ways to sign in), before anyone is signed in.
    const SRC = join(import.meta.dirname, "..", "src");
    const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));
    const offenders = files(SRC)
      .filter((f) => /\.tsx?$/.test(f) && !/[\\/]signin[\\/]/.test(f))
      .flatMap((f) => [...readFileSync(f, "utf8").matchAll(/queryKey:(?!\s*key\()[^,}]*/g)].map((m) => `${f.slice(SRC.length)}: ${m[0]}`));
    expect(offenders).toEqual([]);
  });
});
