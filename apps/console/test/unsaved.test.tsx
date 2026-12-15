// @vitest-environment happy-dom
// Leaving a form through a menu entry: the console's router holds the move while something is not saved, and lets
// it go only when the person agrees.
import * as React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Link, Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { afterEach, describe, expect, it } from "vitest";
import { useUnsavedGuard } from "../src/shell/unsaved";

afterEach(cleanup);

function EditPage() {
  const [text, setText] = React.useState("");
  const guard = useUnsavedGuard(text !== "");
  return (
    <form>
      <label>
        Name
        <input value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {guard.prompt}
    </form>
  );
}

function app() {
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
  const edit = createRoute({ getParentRoute: () => root, path: "/", component: EditPage });
  // As the console's menu: an entry is a link to another page id.
  const usage = createRoute({ getParentRoute: () => root, path: "$pageId", component: () => <h1>Usage page</h1> });
  const router = createRouter({ routeTree: root.addChildren([edit, usage]), history: createMemoryHistory({ initialEntries: ["/"] }) });
  return router;
}

const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));
const prompt = () => screen.queryByText("You have changes that are not saved. Leave without saving them?");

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
    const router = app();
    render(<RouterProvider router={router} />);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Front desk" } });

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
});
