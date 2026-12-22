// @vitest-environment happy-dom
// The form pattern's helpers (shell/form.tsx, shell/formFields.tsx; docs/console-form-pattern.md): a control named by
// its label alone, its one hint as its description, «?» right after the label and opening the details under the
// field, two fields to a row and a missing one leaving no cell, «Advanced settings» closed until a field in it is
// refused or invalid, a unit read with its value, a value that follows the product's until typed. The layout itself
// (controls level, no empty cell at a width) is measured in a browser: e2e/console-next-forms.spec.js.
import * as React from "react";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Input } from "@m-ai-a/ui/components/input";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { Advanced, CheckField, FORM_STACK, FormField, FormRow, HelpLine, Note, UnitInput, useFollow } from "../src/shell/form";
import { TextField, fieldId, focusRefused, labelsIn } from "../src/shell/formFields";

afterEach(cleanup);

const wrap = (ui: React.ReactNode, lang: "en" | "it" = "en") =>
  render(
    <I18nProvider initial={lang} catalogs={CATALOGS}>
      {ui}
    </I18nProvider>,
  );

const described = (el: HTMLElement) =>
  (el.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? `#${id} missing`);

describe("a field", () => {
  it("is named by its label alone and described by its one hint", () => {
    wrap(
      <FormField id="f-name" label="Name" hint="Shown to visitors." more="Up to 80 characters, in the assistant's language.">
        {(p) => <Input {...p} placeholder="Help desk" />}
      </FormField>,
    );
    const box = screen.getByRole("textbox", { name: "Name" });
    expect(box.id).toBe("f-name");
    expect(described(box)).toEqual(["Shown to visitors."]);
  });

  it("puts «?» right after the label, outside it, and opens the details under the field", () => {
    wrap(
      <FormField id="f-tz" label="Time zone" more="Opening hours are read in this zone.">
        {(p) => <Input {...p} />}
      </FormField>,
    );
    const help = screen.getByRole("button", { name: "More about Time zone" });
    // In the label's line, right after the label, not inside it (the label stays the control's whole name).
    const head = help.closest('[data-slot="field-head"]')!;
    expect(head).toBeTruthy();
    expect(help.previousElementSibling?.tagName).toBe("LABEL");
    expect(head.querySelector("label")!.contains(help)).toBe(false);
    const details = document.getElementById(help.getAttribute("aria-controls")!)!;
    expect(details.textContent).toBe("Opening hours are read in this zone.");
    expect(details.hidden).toBe(true);
    expect(help.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(help);
    expect(details.hidden).toBe(false);
    expect(help.getAttribute("aria-expanded")).toBe("true");
    // Under the field, after the control.
    const control = screen.getByRole("textbox", { name: "Time zone" });
    expect(control.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("names «?» in Italian, and with no hint has no description", () => {
    wrap(
      <FormField id="f-it" label="Fuso orario" more="Gli orari si leggono in questo fuso.">
        {(p) => <Input {...p} />}
      </FormField>,
      "it",
    );
    expect(screen.getByRole("button", { name: "Maggiori informazioni su Fuso orario" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Fuso orario" }).hasAttribute("aria-describedby")).toBe(false);
  });

  it("marks a refused value and reads its sentence after the hint", () => {
    wrap(
      <FormField id="f-days" label="Keep for" hint="Empty: for ever." error="Write a number from 1 to 3650." narrow>
        {(p) => <Input {...p} />}
      </FormField>,
    );
    const box = screen.getByRole("textbox", { name: "Keep for" });
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(described(box)).toEqual(["Empty: for ever.", "Write a number from 1 to 3650."]);
    expect(box.closest('[data-slot="field"]')!.getAttribute("data-invalid")).toBe("true");
  });
});

describe("a row", () => {
  const field = (id: string, label: string) => (
    <FormField id={id} label={label}>
      {(p) => <Input {...p} />}
    </FormField>
  );

  it("holds two fields side by side", () => {
    wrap(
      <FormRow>
        {field("r-a", "Provider")}
        {field("r-b", "Model")}
      </FormRow>,
    );
    const row = document.querySelector('[data-slot="field-row"]')!;
    expect(row.querySelectorAll('[data-slot="field"]')).toHaveLength(2);
  });

  it("leaves no cell for a field that is not there: the other is alone in the row", () => {
    wrap(
      <FormRow>
        {field("r-c", "Assistant")}
        {null}
      </FormRow>,
    );
    const grid = document.querySelector('[data-slot="field-row"] > div')!;
    // One child: the grid's `*:only:col-span-full` gives it the whole row.
    expect(grid.children).toHaveLength(1);
    expect(grid.className).toContain("*:only:col-span-full");
  });

  it("puts its fields one under the other when the select's longest choice would be cut at half the row", () => {
    // A row 600px wide at 16px a rem: half is 292px, less the select's sides. Each letter 10px wide.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ font: "", measureText: (t: string) => ({ width: t.length * 10 }) } as never);
    const select = (id: string, label: string, names: string[]) => (
      <FormField id={id} label={label}>
        {(p) => (
          <select {...p} style={{ paddingInlineStart: "12px", paddingInlineEnd: "36px" }}>
            {names.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        )}
      </FormField>
    );
    const show = (names: string[]) =>
      wrap(
        <FormRow whole={names}>
          {select("w-a", "Assistant", names)}
          {field("w-b", "Language")}
        </FormRow>,
      );
    // 24 letters: 240px, in 244px.
    show(["Front desk", "Registry office of today"]);
    expect(document.querySelector('[data-slot="field-row"]')).not.toBeNull();
    cleanup();
    // 25 letters: cut. No row: the two fields stacked, each across.
    show(["Front desk", "Registry offices of today"]);
    expect(document.querySelector('[data-slot="field-row"]')).toBeNull();
    expect(screen.getByLabelText("Assistant").closest('[data-slot="field"]')!.parentElement!.className).toBe(FORM_STACK);
    vi.restoreAllMocks();
  });

  it("refuses a third field", () => {
    expect(() =>
      wrap(
        <FormRow>
          {field("r-d", "A")}
          {field("r-e", "B")}
          {field("r-f", "C")}
        </FormRow>,
      ),
    ).toThrow(/at most two fields/);
  });
});

describe("Advanced settings", () => {
  it("is closed until opened", () => {
    wrap(
      <Advanced>
        <p>Context window</p>
      </Advanced>,
    );
    const fold = document.querySelector<HTMLDetailsElement>('details[data-slot="advanced"]')!;
    expect(fold.open).toBe(false);
    expect(screen.getByText("Advanced settings").tagName).toBe("SUMMARY");
  });

  it("is «Impostazioni avanzate» in Italian", () => {
    wrap(<Advanced>{null}</Advanced>, "it");
    expect(screen.getByText("Impostazioni avanzate")).toBeTruthy();
  });

  it("opens when a field in it is refused", () => {
    const { rerender } = wrap(
      <Advanced>
        <p>Price</p>
      </Advanced>,
    );
    const fold = document.querySelector<HTMLDetailsElement>('details[data-slot="advanced"]')!;
    expect(fold.open).toBe(false);
    rerender(
      <I18nProvider initial="en" catalogs={CATALOGS}>
        <Advanced refused>
          <p>Price</p>
        </Advanced>
      </I18nProvider>,
    );
    expect(fold.open).toBe(true);
  });

  it("opens when a field in it is invalid on submit, before the browser points at it", () => {
    wrap(
      <Advanced>
        <input aria-label="Price" required />
      </Advanced>,
    );
    const fold = document.querySelector<HTMLDetailsElement>('details[data-slot="advanced"]')!;
    act(() => void screen.getByLabelText("Price").dispatchEvent(new Event("invalid", { bubbles: false, cancelable: true })));
    expect(fold.open).toBe(true);
  });

  it("opened by the person, brings its first setting into view and leaves the focus on the toggle", async () => {
    const seen: { el: string; how: ScrollIntoViewOptions | boolean | undefined }[] = [];
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement, how) {
      seen.push({ el: this.textContent ?? "", how });
    });
    wrap(
      <Advanced>
        <p>Context window</p>
        <p>Temperature</p>
      </Advanced>,
    );
    const toggle = screen.getByText("Advanced settings");
    toggle.focus();
    const fold = document.querySelector<HTMLDetailsElement>('details[data-slot="advanced"]')!;
    await act(async () => {
      fireEvent.click(toggle);
      await new Promise((r) => setTimeout(r, 0));
      // The browser sends «toggle» after the click opens it; the test DOM may not.
      fold.dispatchEvent(new Event("toggle"));
    });
    expect(fold.open).toBe(true);
    expect(seen).toEqual([{ el: "Context window", how: expect.objectContaining({ block: "nearest" }) }]);
    expect(document.activeElement).toBe(toggle);
  });

  it("opened for a refused field, scrolls nothing itself: the form focuses that field", () => {
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    const { rerender } = wrap(
      <Advanced>
        <p>Price</p>
      </Advanced>,
    );
    rerender(
      <I18nProvider initial="en" catalogs={CATALOGS}>
        <Advanced refused>
          <p>Price</p>
        </Advanced>
      </I18nProvider>,
    );
    expect(scroll).not.toHaveBeenCalled();
  });
});

describe("a tick box", () => {
  it("has «?» after its text, its hint and the reason it is disabled as its description", () => {
    wrap(
      <CheckField id="c-private" label="Private" hint="Only approved models." reason="Needs a model approved for confidential data." more="The data protection officer approves models." checked={false} onChange={() => {}} disabled />,
    );
    const box = screen.getByRole("checkbox", { name: "Private" });
    expect(described(box)).toEqual(["Only approved models.", "Needs a model approved for confidential data."]);
    const help = screen.getByRole("button", { name: "More about Private" });
    expect(help.previousElementSibling?.textContent).toBe("Private");
  });
});

describe("a line outside a field", () => {
  it("has «?» right after its last word, inside the line, opening what it adds under it", () => {
    wrap(
      <HelpLine id="h-answers" more="When a question matches one of them, the assistant answers with it.">
        Answers your team checked take priority.
      </HelpLine>,
      "it",
    );
    const line = document.getElementById("h-answers")!;
    const help = screen.getByRole("button", { name: "Maggiori informazioni" });
    // In the line, after its text: a dialog described by the line hears the line, and «?» never goes to a line alone.
    expect(line.contains(help)).toBe(true);
    expect(line.textContent).toBe("Answers your team checked take priority.?");
    const more = document.getElementById(help.getAttribute("aria-controls")!)!;
    expect(more.hidden).toBe(true);
    expect(help.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(help);
    expect(more.hidden).toBe(false);
    expect(help.getAttribute("aria-expanded")).toBe("true");
  });

  it("is a plain line when there is nothing more to say, and names «?» after what it is about", () => {
    wrap(
      <>
        <HelpLine id="h-plain">Nothing more here.</HelpLine>
        <HelpLine id="h-named" more="Details." helpName="verified answers">
          A line.
        </HelpLine>
      </>,
    );
    expect(document.getElementById("h-plain")!.querySelector("button")).toBeNull();
    expect(screen.getByRole("button", { name: "More about verified answers" })).toBeTruthy();
  });
});

describe("a note and a unit", () => {
  it("says a note in the warning colour, as a note, with its «?»", () => {
    wrap(
      <Note id="n-eu" more="The provider processes data in the United States.">
        Data is processed outside the EU.
      </Note>,
    );
    const note = screen.getByRole("note");
    expect(note.textContent).toContain("Data is processed outside the EU.");
    expect(screen.getByRole("button", { name: "More about Data is processed outside the EU." })).toBeTruthy();
  });

  it("reads the unit with the value", () => {
    wrap(<UnitInput id="u-price" aria-label="Price in" unit="USD" aria-describedby="other" />);
    const box = screen.getByRole("textbox", { name: "Price in" });
    expect(box.getAttribute("aria-describedby")).toBe("other u-price-unit");
    expect(document.getElementById("u-price-unit")!.textContent).toBe("USD");
  });
});

describe("a value the form fills in", () => {
  it("follows the product's value until the person types; an emptied field follows again from the next change", () => {
    const { result, rerender } = renderHook(({ auto }) => useFollow(auto), { initialProps: { auto: "Claude Opus 5.5" } });
    expect(result.current).toMatchObject({ value: "Claude Opus 5.5", typed: false });
    rerender({ auto: "Claude Haiku 5.5" });
    expect(result.current.value).toBe("Claude Haiku 5.5");
    act(() => result.current.set("Front desk model"));
    rerender({ auto: "Claude Sonnet 5.5" });
    expect(result.current).toMatchObject({ value: "Front desk model", typed: true });
    act(() => result.current.set(""));
    expect(result.current.value).toBe("");
    rerender({ auto: "Claude Opus 5.5" });
    expect(result.current).toMatchObject({ value: "Claude Opus 5.5", typed: false });
  });

  it("keeps a value already saved", () => {
    const { result, rerender } = renderHook(({ auto }) => useFollow(auto, "Saved name"), { initialProps: { auto: "Claude Opus 5.5" } });
    rerender({ auto: "Claude Haiku 5.5" });
    expect(result.current).toMatchObject({ value: "Saved name", typed: true });
  });
});

describe("fields by API path", () => {
  it("marks the refused one, finds labels without «?», and focuses the first refused in the form's order", () => {
    const refused = new Map([["config.url", "Write an address that starts with https://."]]);
    function Form() {
      const [title, setTitle] = React.useState("");
      const [url, setUrl] = React.useState("");
      return (
        <form data-testid="form">
          <TextField form="src" path="config.title" label="Title" more="Shown in answers." value={title} onChange={setTitle} />
          <TextField form="src" path="config.url" label="Address" refused={refused} value={url} onChange={setUrl} placeholder="https://…/v1" />
          <TextField form="src" path="config.timeout" label="Time limit" unit="seconds" narrow value="" onChange={() => {}} />
        </form>
      );
    }
    wrap(<Form />);
    const url = screen.getByRole("textbox", { name: "Address" });
    expect(url.id).toBe(fieldId("src", "config.url"));
    expect(url.getAttribute("aria-invalid")).toBe("true");
    expect(described(url)).toEqual(["Write an address that starts with https://."]);
    const form = screen.getByTestId("form");
    expect(labelsIn(form)).toEqual({ "config.title": "Title", "config.url": "Address", "config.timeout": "Time limit" });
    focusRefused(form, "src", refused);
    expect(document.activeElement).toBe(url);
    expect(described(screen.getByRole("textbox", { name: "Time limit" }))).toEqual(["seconds"]);
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "News" } });
    expect((screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("News");
  });
});
