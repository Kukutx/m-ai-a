// @vitest-environment happy-dom
// The operator hours page: the preview follows the form before Save, a save sends the hours with the revision they were
// read at, the server's checks show where the value is before anything is sent, a save someone else's overtook (409
// `changed`) keeps what was typed and offers to read the hours again with it, and a role without config:write only reads.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OperatorHours } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
const session = vi.hoisted(() => ({ write: true }));
vi.mock("../src/session/api", async (orig) => ({ ...(await orig<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ can: (p: string) => p !== "config:write" || session.write }),
  // The page heading names the console in the tab only when it finds a session.
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["tenant", "me", ...parts],
}));
const { HoursPage } = await import("../src/pages/hours/HoursPage");
const { ApiError } = await import("../src/session/api");

const PATH = "/v1/admin/operator-hours";
const closedWeek = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
const nine = [{ from: "09:00", to: "17:00" }];
const office: OperatorHours = {
  timeZone: "Europe/Rome",
  weekly: { ...closedWeek, mon: nine, tue: nine, wed: nine, thu: nine, fri: nine },
  exceptions: [],
  outsideHours: "contact",
  message: null,
};
const status = { open: true, opensAt: null, closesAt: null };

/** A server holding the hours at a revision; a PUT with an older revision is refused and saves nothing. */
function server(start: OperatorHours | null, revision = 3) {
  const state = { hours: start, revision, puts: [] as Record<string, unknown>[], gets: 0 };
  api.mockImplementation(async (path: string, opts: { method?: string; body?: Record<string, unknown> } = {}) => {
    if (path !== PATH) throw new Error(`unexpected ${opts.method ?? "GET"} ${path}`);
    if (!opts.method) {
      state.gets++;
      return { hours: state.hours, status, revision: state.revision };
    }
    const body = opts.body!;
    state.puts.push(body);
    if (body.revision !== undefined && body.revision !== state.revision) throw new ApiError(409, "conflict", "changed", { reason: "changed", revision: body.revision, current: state.revision }, "changed");
    state.hours = body.hours as OperatorHours | null;
    state.revision++;
    return { hours: state.hours, status, revision: state.revision };
  });
  return state;
}

function show() {
  const root = createRootRoute({ component: () => <><HoursPage /><Outlet /></> });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/"] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

const save = () => fireEvent.submit(screen.getByRole("form", { name: "Operator hours" }));
const preview = () => within(screen.getByRole("complementary"));

beforeEach(() => {
  api.mockReset();
  session.write = true;
  // Thursday 17 December 2026, 10:00 in Rome.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-17T09:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("operator hours", () => {
  it("previews a change before Save, then saves it with the revision it read", async () => {
    const s = server(office);
    show();
    await screen.findByRole("complementary");
    expect(preview().getByText("Open now")).toBeTruthy();
    expect(preview().getByText("Someone from the team answers until 17:00.")).toBeTruthy();
    expect(preview().getByText("As saved.")).toBeTruthy();

    // Thursday closes at 12:00 today: the preview says so before anything is saved.
    fireEvent.change(screen.getByLabelText("Thursday, range 1: to"), { target: { value: "12:00" } });
    expect(preview().getByText("Someone from the team answers until 12:00.")).toBeTruthy();
    expect(preview().getByText("With your changes, not saved yet.")).toBeTruthy();
    expect(screen.getByText("Changes not saved yet.")).toBeTruthy();

    // Saturday on: it gets 09:00–17:00.
    fireEvent.click(screen.getByRole("switch", { name: "Saturday" }));
    expect((screen.getByLabelText("Saturday, range 1: from") as HTMLInputElement).value).toBe("09:00");

    save();
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(s.puts).toEqual([{ hours: { ...office, weekly: { ...office.weekly, thu: [{ from: "09:00", to: "12:00" }], sat: nine } }, revision: 3 }]);
    expect(screen.queryByText("Changes not saved yet.")).toBeNull();
    expect(preview().getByText("As saved.")).toBeTruthy();
  });

  it("marks a refused value where it is and sends nothing", async () => {
    const s = server(office);
    show();
    const to = (await screen.findByLabelText("Tuesday, range 1: to")) as HTMLInputElement;
    fireEvent.change(to, { target: { value: "08:00" } });
    // A wrong value is said at once; the preview waits for it.
    expect(screen.getByText(/^Tuesday, range 1: to: the end must come after the start/)).toBeTruthy();
    expect(to.getAttribute("aria-invalid")).toBe("true");
    expect(preview().getByText("Correct the values marked on the form to see the preview.")).toBeTruthy();

    // A range left empty is said only once Save is pressed; focus goes to the first marked value.
    fireEvent.click(screen.getByRole("button", { name: "Add a range to Wednesday" }));
    expect((screen.getByLabelText("Wednesday, range 2: from") as HTMLInputElement).value).toBe("");
    expect(screen.queryByText(/^Wednesday, range 2: from/)).toBeNull();
    save();
    expect(screen.getByText(/^Wednesday, range 2: from: write a time/)).toBeTruthy();
    expect(screen.getByText("3 values to correct, marked on the form.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(to));
    expect(s.puts).toEqual([]);
  });

  it("after someone else's save, reads the hours again with this person's changes kept", async () => {
    const s = server(office);
    show();
    fireEvent.click(await screen.findByRole("switch", { name: "Saturday" }));
    // Meanwhile someone else moves Tuesday's start, in another tab.
    s.hours = { ...office, weekly: { ...office.weekly, tue: [{ from: "08:00", to: "17:00" }] } };
    s.revision = 4;

    save();
    expect(await screen.findByText("Someone else saved a change meanwhile, so this was not saved.", { exact: false })).toBeTruthy();
    expect(s.puts).toHaveLength(1);
    expect((screen.getByLabelText("Saturday, range 1: from") as HTMLInputElement).value).toBe("09:00");

    fireEvent.click(screen.getByRole("button", { name: "Reload and keep my changes" }));
    expect(await screen.findByText("Reloaded as saved by the other person, with your changes kept.", { exact: false })).toBeTruthy();
    expect((screen.getByLabelText("Tuesday, range 1: from") as HTMLInputElement).value).toBe("08:00");
    expect((screen.getByLabelText("Saturday, range 1: from") as HTMLInputElement).value).toBe("09:00");

    save();
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(s.puts[1]).toEqual({ hours: { ...office, weekly: { ...office.weekly, tue: [{ from: "08:00", to: "17:00" }], sat: nine } }, revision: 4 });
  });

  it("warns before a schedule is replaced by always open, and saves no hours then", async () => {
    const s = server(office);
    show();
    fireEvent.click(await screen.findByRole("radio", { name: "At any time" }));
    expect(screen.getByText("Saving removes the weekly hours and the special days: requests for a person then come in at any hour.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Weekly hours" })).toBeNull();
    expect(preview().getByText("Always open")).toBeTruthy();
    save();
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(s.puts).toEqual([{ hours: null, revision: 3 }]);
  });

  it("adds a special day that the preview takes in once its date is a day", async () => {
    const s = server(office);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add a special day" }));
    const date = screen.getByLabelText("Date") as HTMLInputElement;
    expect(document.activeElement).toBe(date);
    fireEvent.change(date, { target: { value: "2026-12-18" } });
    fireEvent.change(screen.getByLabelText("Note for the team"), { target: { value: "Staff meeting" } });
    const day = preview().getAllByRole("listitem")[1]!;
    expect(day.textContent).toContain("Closed");
    expect(day.textContent).toContain("Special day: Staff meeting");
    save();
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(s.puts[0]).toEqual({ hours: { ...office, exceptions: [{ date: "2026-12-18", yearly: false, ranges: [], note: "Staff meeting" }] }, revision: 3 });
  });

  it("only shows the hours to a role without config:write", async () => {
    server(office);
    session.write = false;
    show();
    expect(await screen.findByText("Your role can see the operator hours but not change them.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByRole("switch", { name: "Saturday" }).closest("fieldset")!.disabled).toBe(true);
    expect(preview().getByText("Open now")).toBeTruthy();
  });

  it("starts a first schedule from Monday to Friday, 09:00–17:00", async () => {
    const s = server(null, 0);
    show();
    fireEvent.click(await screen.findByRole("radio", { name: "On a weekly schedule" }));
    expect((screen.getByLabelText("Monday, range 1: from") as HTMLInputElement).value).toBe("09:00");
    save();
    expect(await screen.findByText("Saved.")).toBeTruthy();
    const sent = s.puts[0]!.hours as OperatorHours;
    expect(sent.weekly.fri).toEqual(nine);
    expect(sent.weekly.sat).toEqual([]);
    expect(s.puts[0]!.revision).toBe(0);
  });
});
