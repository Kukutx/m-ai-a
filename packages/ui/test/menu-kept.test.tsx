// @vitest-environment happy-dom
// The side menu keeps its form and width in the browser only under the name the app gives it (components/ui/sidebar.tsx).
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Sidebar, SidebarFold, SidebarProvider } from "../src/components/ui/sidebar";
import { applyMenuWidth, keepMenu } from "../src/lib/menu-width";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  // As wide as a desktop: the menu stands beside the page.
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const Menu = ({ kept }: { kept?: string }) => (
  <SidebarProvider {...(kept ? { kept } : {})}>
    <Sidebar collapsible="icon">
      <SidebarFold />
    </Sidebar>
  </SidebarProvider>
);
const button = () => screen.getByRole("button", { name: /the menu$/ });
const edge = () => screen.getByRole("separator");

describe("the side menu's form and width", () => {
  it("writes nothing in the browser without a name", () => {
    render(<Menu />);
    fireEvent.click(button());
    expect(button().getAttribute("aria-expanded")).toBe("false");
    fireEvent.dblClick(edge());
    expect(button().getAttribute("aria-expanded")).toBe("true");
    expect(localStorage.length).toBe(0);
  });

  it("keeps them under the app's own name, and opens as it was left", () => {
    render(<Menu kept="an-app" />);
    fireEvent.click(button());
    expect(Object.entries(localStorage)).toEqual([["an-app", '{"rail":true}']]);
    cleanup();
    render(<Menu kept="an-app" />);
    expect(button().getAttribute("aria-expanded")).toBe("false");
    cleanup();
    render(<Menu kept="another" />);
    expect(button().getAttribute("aria-expanded")).toBe("true");
  });

  it("changes only what is changed, whatever another tab wrote meanwhile", () => {
    keepMenu("an-app", { width: 300 });
    keepMenu("an-app", { rail: true });
    keepMenu("an-app", { width: 260 });
    expect(JSON.parse(localStorage.getItem("an-app")!)).toEqual({ width: 260, rail: true });
    applyMenuWidth("an-app");
    expect(document.documentElement.style.getPropertyValue("--sidebar-set")).toBe("16.25rem");
    keepMenu("an-app", { width: undefined });
    keepMenu("an-app", { rail: undefined });
    expect(localStorage.length).toBe(0);
  });
});
