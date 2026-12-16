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

it("gives each refused field its own line", () => {
  const two = new ApiError(
    400,
    "bad_request",
    undefined,
    [
      { path: "question", code: "too_big", origin: "string", maximum: 500, message: "Too big" },
      { path: "answer", code: "too_small", origin: "string", minimum: 1, message: "Too small" },
    ] as unknown as Record<string, unknown>,
    "Invalid",
  );
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <ErrorNotice error={two} labels={{ question: "Visitor's question", answer: "Answer" }} />
    </I18nProvider>,
  );
  const lines = [...screen.getByRole("alert").querySelectorAll("p")].map((p) => p.textContent);
  expect(lines).toHaveLength(2);
  expect(lines[0]).toContain("Visitor's question: too long (at most 500 characters).");
  expect(lines[1]).toContain("Answer");
});
