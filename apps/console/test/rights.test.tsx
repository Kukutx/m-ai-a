// @vitest-environment happy-dom
// When a person's sites change, nothing that was read before stays: what no page shows is dropped, what is on the page
// gives way to its new answer without blinking, or goes when none comes, and the rows of before do not come back while
// others are read; every tab learns it. What is still on its way when somebody leaves is not kept. And a card whose
// reading failed later is read again by itself, as one that failed at first.
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { browser, json, ME, refusal } from "./browser";
import { useAgain, useKept, useLastShown } from "../src/live/keep";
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
/** Rows that stay while others are read, as when a page's filters change. */
function Filtered({ of }: { of: string }) {
  const key = useQueryKey();
  const rows = useQuery({ queryKey: key("rows", of), queryFn: ({ signal }) => api<string>(`/v1/admin/rows/${of}`, { signal }), placeholderData: useLastShown() });
  return <p>{rows.data ?? (rows.isError ? "Not read" : "Loading")}</p>;
}
/** A card with a reading of its own beside the page's. */
function Card() {
  const key = useQueryKey();
  const ask = ({ signal }: { signal: AbortSignal }) => api<string>("/v1/admin/rows/card", { signal });
  const card = useQuery({ queryKey: key("card"), queryFn: ask });
  useAgain(card, ["card"], ask);
  return <p>{card.data ?? "Not read"}</p>;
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
type Page = "rows" | "late" | "filtered" | "card";
function App({ client, page }: { client: QueryClient; page: Page }) {
  session = useSession();
  if (session.state.status !== "signed-in") return <p>Signed out</p>;
  if (page === "filtered") return <Filtered of={place} />;
  if (page === "card") return <Card />;
  return (
    <>
      <Rows of={place} />
      <Rows of="other" />
      {page === "late" ? <Late client={client} /> : null}
    </>
  );
}

/** Signed in, on a server where the person sees `sites`; `answer`: what it gives for rows; `me`: whether it says who they are (null: no answer at all). */
async function start(page: Page = "rows") {
  const see = { sites: ["old"] as string[] | null, me: true as boolean | null, answer: (of: string): Response | Promise<Response> => json(`${of} of ${see.sites}`) };
  const b = browser((path) => (path.startsWith("/v1/admin/rows/") ? see.answer(path.split("/").at(-1)!) : null));
  const server = globalThis.fetch;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path !== "/v1/admin/me") return server(path, init);
    const res = await server(path, init);
    if (!res.ok) return res;
    if (see.me === null) return new Promise<Response>(() => undefined);
    return see.me ? json({ ...ME.A, permissions: ["config:read"], widgetScope: see.sites }) : new Response("busy", { status: 503 });
  });
  b.signIn("A");
  place = "one";
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = () => (
    <QueryClientProvider client={client}>
      <SessionProvider>
        <App client={client} page={page} />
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
  const text = () => view.container.textContent;
  /** `words` come on the page, however long this machine takes. */
  const shows = async (words: string) => {
    for (let i = 0; i < 150 && text() !== words; i++) await settle(20);
    expect(text()).toBe(words);
  };
  return { b, see, client, go, kept, text, shows };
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

/** The other tab's word, and what follows of it, while the clock is the test's. */
const saidNow = async (word: string) => {
  const bus = new BroadcastChannel(CHANNEL);
  bus.postMessage(word);
  await act(async () => await new Promise((r) => setImmediate(() => setImmediate(() => setImmediate(r)))));
  bus.close();
};
const pass = async (seconds: number) => {
  for (let i = 0; i < seconds; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
};

it("a server that never says who they are is asked again, once the wait for its answer is over", async () => {
  const { see, text, b } = await start();
  const asked = () => b.paths().filter((p) => p === "GET /v1/admin/me").length;
  const before = asked();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  see.sites = ["new"];
  see.me = null;
  await saidNow("sites");
  await pass(28);
  expect([asked() - before, text()]).toEqual([1, "one of oldother of old"]);
  see.me = true;
  await pass(6);
  expect([asked() - before, text()]).toEqual([2, "one of newother of new"]);
});

it("rows kept while others are read go with the sites, refused or without an answer, and do not come back", async () => {
  const { see, go, text, shows, client } = await start("filtered");
  await shows("one of old");
  let answered!: (r: Response) => void;
  const waits = () => new Promise<Response>((r) => (answered = r));
  see.answer = waits;
  await go("two");
  expect(text()).toBe("one of old");
  see.sites = ["new"];
  await said("sites");
  await shows("Loading");
  // Refused, then asked again: nothing of before while it is.
  see.answer = () => refusal(503, "busy");
  answered(refusal(503, "busy"));
  await shows("Not read");
  see.answer = waits;
  void client.refetchQueries();
  await shows("Loading");
  answered(json("two of new"));
  await shows("two of new");
  // What is theirs now stays while others are read.
  await go("one");
  expect(text()).toBe("two of new");
});

it("no page of a customer's keeps its last answer by the library's own means", () => {
  const pages = join(import.meta.dirname, "../src/pages");
  const files = readdirSync(pages, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
  expect(files.length).toBeGreaterThan(20);
  expect(files.filter((f) => readFileSync(join(pages, f), "utf8").includes("keepPreviousData"))).toEqual([]);
});

it("an answer that comes as somebody leaves is not kept", async () => {
  const { client, kept } = await start("late");
  await vi.waitFor(() => expect(draws).not.toBeNull());
  const clear = client.clear.bind(client);
  // In the moment between what is forgotten and the page taken down.
  vi.spyOn(client, "clear").mockImplementation(() => (clear(), draws!()));
  await act(() => session.signOut());
  await settle(150);
  expect(screen.getByText("Signed out")).toBeTruthy();
  expect(kept()).not.toContain("Theirs");
});

it("a card read again and refused keeps what it says, and is read again by itself until it is there", async () => {
  const { see, text, shows, client } = await start("card");
  await shows("card of old");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  see.answer = () => refusal(503, "busy");
  await act(() => client.refetchQueries());
  await pass(1);
  expect(client.getQueryCache().getAll().some((q) => q.state.status === "error")).toBe(true);
  expect(text()).toBe("card of old");
  see.answer = () => json("card of now");
  await pass(25);
  expect(text()).toBe("card of old");
  await pass(30);
  expect(text()).toBe("card of now");
});
