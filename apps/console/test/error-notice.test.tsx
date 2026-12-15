// @vitest-environment happy-dom
// A refused form names the field as the form shows it: ErrorNotice passes the form's labels to the error words.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { ApiError } from "../src/session/api";
import { ErrorNotice } from "../src/shell/ErrorNotice";

afterEach(cleanup);

const tooLong = () => new ApiError(400, "bad_request", undefined, [{ path: "question", code: "too_big", origin: "string", maximum: 500, message: "Too big" }] as unknown as Record<string, unknown>, "Invalid");

it("names a refused field by the form's label", () => {
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <ErrorNotice title="Not saved" error={tooLong()} labels={{ question: "Visitor's question" }} />
    </I18nProvider>,
  );
  expect(screen.getByRole("alert").textContent).toContain("Visitor's question: too long (at most 500 characters).");
});

it("without labels, names it as the server does", () => {
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <ErrorNotice error={tooLong()} />
    </I18nProvider>,
  );
  expect(screen.getByRole("alert").textContent).toContain("Question: too long (at most 500 characters).");
});
