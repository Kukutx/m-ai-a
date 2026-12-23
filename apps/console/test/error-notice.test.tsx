// @vitest-environment happy-dom
// A refused form names the field as the form shows it: ErrorNotice passes the form's labels to the error words. A refusal
// (403) speaks of the role only when a right is missing.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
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

describe("a refusal (403)", () => {
  const words = (reason: string | undefined, details: Record<string, unknown> = {}) => {
    cleanup();
    render(
      <I18nProvider initial="en" catalogs={CATALOGS}>
        <ErrorNotice error={new ApiError(403, "forbidden", reason, reason || Object.keys(details).length ? { ...(reason ? { reason } : {}), ...details } : undefined, "the server's words")} />
      </I18nProvider>,
    );
    return screen.getByRole("alert").textContent!;
  };

  it("speaks of the role only when a right is missing, with the role's own name", () => {
    expect(words("platform_permission", { permission: "platform:tenants.write", role: "operations" })).toBe("Your role (Operations) does not allow this. Ask an administrator.");
    expect(words(undefined, { permission: "users:write", role: "editor" })).toBe("Your role (Editor) does not allow this. Ask an administrator.");
    for (const r of [undefined, "platform_permission", "cannot_answer", "team_reply", "security_manage", "site_scope"]) expect(words(r), r).toContain("Your role does not allow this.");
  });

  it("says what was wrong with a code or a password, never the role", () => {
    expect(words("step_up", { cause: "code_wrong" })).toBe("The code is wrong. Check that your phone's time is correct.");
    expect(words("step_up", { cause: "code_used" })).toBe("This code was already used. Wait for the next code (at most 30 seconds).");
    expect(words("step_up")).toBe("The current password or code is wrong.");
  });

  it("asked of a key: a person signs in to do it", () => {
    for (const r of ["person_only", "operator_required"]) expect(words(r)).toBe("Only a person signed in to the console can do this, not an admin key.");
  });

  it("for any other reason, sends nobody to an administrator and gives the server's words", () => {
    for (const r of ["shared_installation", "support_scope", "a_reason_of_a_newer_server"]) {
      expect(words(r), r).toMatch(/^The server refused this step\. The technical details say why\./);
      expect(words(r), r).toContain("the server's words");
      expect(words(r), r).not.toMatch(/role|administrator/i);
    }
  });
});
