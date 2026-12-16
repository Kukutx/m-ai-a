// @vitest-environment happy-dom
// Leaving a form through a menu entry: the console's router holds the move while something is not saved, and lets
// it go only when the person agrees. A save that moves on, a Cancel that moves to a list, and a move that stays on
// the page do not ask; two forms holding typed text ask once.
import * as React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Link, Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter, useNavigate } from "@tanstack/react-router";
import { afterEach, describe, expect, it } from "vitest";
import { useUnsavedGuard } from "../src/shell/unsaved";

afterEach(cleanup);

function EditPage({ label = "Name" }: { label?: string }) {
  const [text, setText] = React.useState("");
  const [saved, setSaved] = React.useState("");
  const guard = useUnsavedGuard(text !== saved);
  const navigate = useNavigate();
  const toUsage = () => void navigate({ to: "/$pageId", params: { pageId: "usage" } });
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <label>
        {label}
        <input value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <button
        type="button"
        onClick={() => {
          // A save that answered: the form moves on to the list.
          setSaved(text);
          guard.allowNextMove();
          toUsage();
        }}
      >
        Save
      </button>
      <button type="button" onClick={() => guard.leave(toUsage)}>
        Cancel
      </button>
      <button type="button" onClick={() => void navigate({ to: "/", search: { days: 7 } })}>
        Same page
      </button>
      {guard.prompt}
    </form>
  );
}

function app(Page: () => React.ReactNode = () => <EditPage />) {
  const root = createRootRoute({
    component: () => (
      <>
        <nav aria-label="Menu">
          <Link to="/$pageId" params={{ pageId: "usage" }}>
            Usage
          </Link>
        </nav>
        <Outlet />
      </>
    ),
  });
  const edit = createRoute({ getParentRoute: () => root, path: "/", component: Page });
  // As the console's menu: an entry is a link to another page id.
  const usage = createRoute({ getParentRoute: () => root, path: "$pageId", component: () => <h1>Usage page</h1> });
  const router = createRouter({ routeTree: root.addChildren([edit, usage]), history: createMemoryHistory({ initialEntries: ["/"] }) });
  return router;
}

const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));
const prompt = () => screen.queryByText("You have changes that are not saved. Leave without saving them?");

async function typed() {
  const router = app();
  render(<RouterProvider router={router} />);
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Front desk" } });
  return router;
}

describe("leaving a form through a menu entry", () => {
  it("goes at once when nothing was typed", async () => {
    const router = app();
    render(<RouterProvider router={router} />);
    await screen.findByLabelText("Name");
    fireEvent.click(screen.getByRole("link", { name: "Usage" }));
    await screen.findByText("Usage page");
    expect(prompt()).toBeNull();
  });

  it("asks first when something was typed: stays on Keep editing, goes on Leave without saving", async () => {
    const router = await typed();
    fireEvent.click(screen.getByRole("link", { name: "Usage" }));
    await settle();
    expect(prompt()).not.toBeNull();
    expect(router.state.location.pathname).toBe("/");

    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await settle();
    expect(prompt()).toBeNull();
    expect(router.state.location.pathname).toBe("/");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Front desk");

    fireEvent.click(screen.getByRole("link", { name: "Usage" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Leave without saving" }));
    await screen.findByText("Usage page");
    expect(router.state.location.pathname).toBe("/usage");
  });

  it("does not ask after a save that moves on", async () => {
    const router = await typed();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Usage page");
    expect(prompt()).toBeNull();
    expect(router.state.location.pathname).toBe("/usage");
  });

  it("asks once for a Cancel that moves to another page", async () => {
    const router = await typed();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await settle();
    expect(prompt()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Leave without saving" }));
    await screen.findByText("Usage page");
    expect(prompt()).toBeNull();
    expect(router.state.location.pathname).toBe("/usage");
  });

  it("lets a move that stays on the page pass, and still asks on the next menu entry", async () => {
    const router = await typed();
    fireEvent.click(screen.getByRole("button", { name: "Same page" }));
    await settle();
    expect(prompt()).toBeNull();
    expect(router.state.location.search).toEqual({ days: 7 });
    fireEvent.click(screen.getByRole("link", { name: "Usage" }));
    await settle();
    expect(prompt()).not.toBeNull();
  });

  it("asks once when two forms hold typed text, and both let the move go", async () => {
    const router = app(() => (
      <>
        <EditPage />
        <EditPage label="Note" />
      </>
    ));
    render(<RouterProvider router={router} />);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Front desk" } });
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Opens at nine" } });
    fireEvent.click(screen.getByRole("link", { name: "Usage" }));
    await settle();
    expect(screen.getAllByText("You have changes that are not saved. Leave without saving them?")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Leave without saving" }));
    await screen.findByText("Usage page");
    expect(prompt()).toBeNull();
    expect(router.state.location.pathname).toBe("/usage");
  });
});
