// @vitest-environment happy-dom
// A part of the console in a file of its own (src/lazyFile.tsx): asked for once more by itself when it does not come,
// then said, never blank, and never a reload the person did not ask for.
import * as React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { lazyFile, PageBroke } from "../src/lazyFile";

const Page = ({ name }: { name: string }) => <h1>{name}</h1>;
const draw = (Part: React.ComponentType<{ name: string }>) =>
  act(async () => {
    render(
      <I18nProvider initial="en" catalogs={CATALOGS}>
        <React.Suspense fallback={null}>
          <Part name="Customers" />
        </React.Suspense>
      </I18nProvider>,
    );
  });
const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a page that broke while it was drawn", () => {
  it("says so in the person's language with a way to reload, never the fault's own words", async () => {
    await act(async () => {
      render(
        <I18nProvider initial="it" catalogs={CATALOGS}>
          <PageBroke error={new TypeError("x is undefined")} />
        </I18nProvider>,
      );
    });
    expect(screen.getByRole("alert").textContent).toContain("Questa pagina ha smesso di funzionare");
    expect(screen.getByRole("button", { name: "Ricarica la pagina" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("undefined");
  });
});

describe("a file of the console", () => {
  it("is downloaded once, however often it is drawn", async () => {
    const load = vi.fn(async () => Page);
    const Part = lazyFile(load);
    await draw(Part);
    expect(screen.getByRole("heading", { name: "Customers" })).toBeTruthy();
    cleanup();
    await draw(Part);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("already there, as when the router has waited for it, is drawn at once: nothing on the screen is hidden meanwhile", async () => {
    const Part = lazyFile(async () => Page);
    await Part.preload();
    const waiting = vi.fn(() => null);
    const Waiting = () => waiting();
    await act(async () => {
      render(
        <React.Suspense fallback={<Waiting />}>
          <Part name="Customers" />
        </React.Suspense>,
      );
    });
    expect(screen.getByRole("heading", { name: "Customers" })).toBeTruthy();
    expect(waiting).not.toHaveBeenCalled();
  });

  it("refused once, is asked for again after a moment", async () => {
    const load = vi.fn(async () => Page).mockRejectedValueOnce(new TypeError("Failed to fetch dynamically imported module"));
    await draw(lazyFile(load));
    expect(load).toHaveBeenCalledTimes(1);
    await later(1000);
    expect(screen.getByRole("heading", { name: "Customers" })).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("refused again, says so with a way to reload; opened again later, is asked for again", async () => {
    let up = false;
    const load = vi.fn(async () => {
      if (!up) throw new TypeError("Failed to fetch dynamically imported module");
      return Page;
    });
    const Part = lazyFile(load, { whole: true });
    await draw(Part);
    await later(1000);
    expect(screen.getByRole("alert").textContent).toContain("This page could not be loaded");
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeTruthy();
    await later(60_000);
    expect(load).toHaveBeenCalledTimes(2);
    cleanup();
    up = true;
    await draw(Part);
    expect(screen.getByRole("heading", { name: "Customers" })).toBeTruthy();
  });
});
