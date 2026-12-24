// @vitest-environment happy-dom
// When a person's sites change, nothing that was read before stays: what no page shows is dropped, what is on the page
// gives way to its new answer without blinking, or goes when none comes; every tab learns it. And what is still on its way
// when somebody leaves is not kept.
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { browser, json, ME, refusal } from "./browser";
import { useKept } from "../src/live/keep";
import { api, runOn } from "../src/session/api";
import { SessionProvider, useQueryKey, useSession } from "../src/session/session";

const CHANNEL = "m-ai-a-console-session";
const settle = (ms = 30) => act(async () => await new Promise((r) => setTimeout(r, ms)));
const lookedAt = async () => {
  await act(async () => void window.dispatchEvent(new Event("focus")));
  await settle();
};
const said = async (word: string) => {
  const bus = new BroadcastChannel(CHANNEL);
  bus.postMessage(word);
  await settle();
  bus.close();
};

let session: ReturnType<typeof useSession>;
let place: "one" | "two" = "one";
let draws: (() => void) | null = null;
function Rows({ of }: { of: string }) {
  const key = useQueryKey();
  const rows = useQuery({ queryKey: key("rows", of), queryFn: ({ signal }) => api<string>(`/v1/admin/rows/${of}`, { signal }) });
  return <p>{rows.data ?? (rows.isError ? "Not read" : "Loading")}</p>;
}
/** A page that keeps up by itself, whose reading is answered when the test says so. */
function Late({ client }: { client: QueryClient }) {
  const key = useQueryKey();
  useKept(
    "there",
    "late",
    {
      read: async (_why, _signal, still) => {
        await new Promise<void>((r) => (draws = r));
        await still();
        client.setQueryData(key("late"), "Theirs");
        return false;
      },
      concerns: () => false,
      every: [1, 1],
      gap: [1, 1],
    },
    Date.now() - 10_000,
  );
  return null;
}
function App({ client, late }: { client: QueryClient; late: boolean }) {
  session = useSession();
  if (session.state.status !== "signed-in") return <p>Signed out</p>;
  return (
    <>
      <Rows of={place} />
      <Rows of="other" />
      {late ? <Late client={client} /> : null}
    </>
  );
}

/** Signed in, on a server where the person sees `sites`; `answer`: what it gives for rows. */
async function start({ late = false } = {}) {
  const see = { sites: ["old"] as string[] | null, me: true, answer: (of: string): Response | Promise<Response> => json(`${of} of ${see.sites}`) };
  const b = browser((path) => (path.startsWith("/v1/admin/rows/") ? see.answer(path.split("/").at(-1)!) : null));
  const server = globalThis.fetch;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path !== "/v1/admin/me") return server(path, init);
    const res = await server(path, init);
    if (!res.ok) return res;
    return see.me ? json({ ...ME.A, permissions: ["config:read"], widgetScope: see.sites }) : new Response("busy", { status: 503 });
  });
  b.signIn("A");
  place = "one";
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = () => (
    <QueryClientProvider client={client}>
      <SessionProvider>
        <App client={client} late={late} />
      </SessionProvider>
    </QueryClientProvider>
  );
  const view = render(app());
  await settle();
  const go = async (to: typeof place) => {
    place = to;
    view.rerender(app());
    await settle();
  };
  const kept = () => JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data ?? null));
  return { b, see, client, go, kept, text: () => view.container.textContent };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  runOn(null);
});

it("told by another tab: what is on the page changes in one go, what no page shows is dropped, and the others are told", async () => {
  const { see, go, kept, text, b } = await start();
  await go("two");
  expect(kept()).toContain("one of old");
  const heard: unknown[] = [];
  const bus = new BroadcastChannel(CHANNEL);
  bus.onmessage = ({ data }: MessageEvent) => heard.push(data);
  let open!: () => void;
  const until = new Promise<void>((r) => (open = r));
  see.sites = ["new"];
  see.answer = async (of) => (await until, json(`${of} of new`));
  await said("sites");
  // What no page shows is gone at once; the page itself does not blink while it is read again.
  expect(kept()).not.toContain("one of old");
  expect(text()).toBe("two of oldother of old");
  await act(async () => open());
  await settle();
  expect(text()).toBe("two of newother of new");
  expect(kept()).not.toContain("old");
  expect(heard.filter((x) => x === "sites")).toHaveLength(2);
  // Told again, with nothing new: nothing is read, and nobody is told.
  const before = b.paths().filter((p) => p.includes("/rows/")).length;
  await said("sites");
  expect(b.paths().filter((p) => p.includes("/rows/")).length).toBe(before);
  expect(heard.filter((x) => x === "sites")).toHaveLength(3);
  bus.close();
});

it("what cannot be read again does not stay, refused or without an answer", async () => {
  const { see, text } = await start();
  see.sites = ["new"];
  see.answer = (of) => (of === "other" ? json("other of new") : refusal(404, "not_found"));
  await said("sites");
  expect(text()).toBe("Not readother of new");
  // No answer at all.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  see.sites = ["newer"];
  see.answer = () => new Promise<Response>(() => undefined);
  const bus = new BroadcastChannel(CHANNEL);
  bus.postMessage("sites");
  await act(async () => await new Promise((r) => setImmediate(() => setImmediate(() => setImmediate(r)))));
  for (let i = 0; i < 10; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(1_100)));
  expect(text()).toBe("LoadingLoading");
  bus.close();
});

it("a tab looked at again asks by itself, again when no answer comes; a hidden one waits until it is seen", async () => {
  const { see, text, b } = await start();
  const asked = () => b.paths().filter((p) => p === "GET /v1/admin/me").length;
  see.sites = ["new"];
  let hidden = true;
  Object.defineProperty(document, "visibilityState", { get: () => (hidden ? "hidden" : "visible"), configurable: true });
  const before = asked();
  await said("sites");
  expect([asked() - before, text()]).toEqual([0, "one of oldother of old"]);
  hidden = false;
  see.me = false;
  await lookedAt();
  expect([asked() - before, text()]).toEqual([1, "one of oldother of old"]);
  see.me = true;
  await settle(2_600);
  expect([asked() - before, text()]).toEqual([2, "one of newother of new"]);
});

it("an answer that comes as somebody leaves is not kept", async () => {
  const { client, kept } = await start({ late: true });
  await vi.waitFor(() => expect(draws).not.toBeNull());
  const clear = client.clear.bind(client);
  // In the moment between what is forgotten and the page taken down.
  vi.spyOn(client, "clear").mockImplementation(() => (clear(), draws!()));
  await act(() => session.signOut());
  await settle(150);
  expect(screen.getByText("Signed out")).toBeTruthy();
  expect(kept()).not.toContain("Theirs");
});
