// @vitest-environment happy-dom
// Where a widget is shown: an alarm only for one that no page can show (pages/widgets/WidgetsPage.tsx).
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { Sites } from "../src/pages/widgets/WidgetsPage";

afterEach(cleanup);
const draw = (widget: Parameters<typeof Sites>[0]["widget"]) => render(<I18nProvider initial="en" catalogs={CATALOGS}><Sites widget={widget} /></I18nProvider>);

it("alarms for a website's widget with no site, never for a messaging channel's", () => {
  draw({ kind: "website", allowedOrigins: [] });
  expect(screen.getByText("none (blocked everywhere)").closest("[data-slot=badge]")).toBeTruthy();
  cleanup();
  const { container } = draw({ kind: "channel", allowedOrigins: [] });
  expect(container.textContent).toBe("Messaging");
  expect(container.querySelector("[data-slot=badge]")).toBeNull();
});
