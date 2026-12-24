// @vitest-environment happy-dom
/**
 * Console (1.0.52): leaving a form asks first only when something in it changed. A form is changed when a field's value
 * differs from what was drawn or last saved: typed and put back is no change, and neither is an event that changes no
 * value (a browser's autofill or a redraw that leaves the value as it was). A change no field's value shows (a row or a
 * language added, markUnsaved) stays a change until saved. A service's secret is a field password managers do not fill
 * with the person's sign-in. The console's ui.js runs on happy-dom, in English.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The sign-in's file leads to every page; the widget editor reads the widget's own bundle, which no test builds.
vi.mock("../static/admin/views/widgets.js", () => ({ widgets: () => {}, choice: () => null, disclosure: () => null, secretBox: () => null }));

let ui: any;

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  ui = await import("../static/admin/lib/ui.js");
});
beforeEach(() => {
  document.body.replaceChildren();
});

/** A guarded form as a page draws it: a name, a switch, a choice and a text; returns it with its saved(). */
function drawForm() {
  const name = ui.h("input", { name: "name", value: "Sportello" });
  const on = ui.h("input", { type: "checkbox", name: "on", checked: true });
  const pick = ui.h("select", { name: "pick" }, ui.h("option", { value: "a", text: "A" }), ui.h("option", { value: "b", text: "B", selected: true }));
  const text = ui.h("textarea", { name: "text", value: "Buongiorno" });
  const form = ui.h("form", {}, name, on, pick, text);
  document.body.append(form);
  const saved = ui.guardUnsaved(form);
  return { form, saved, name, on, pick, text };
}
const send = (el: Element, type = "input") => el.dispatchEvent(new Event(type, { bubbles: true }));
const changed = (form: HTMLFormElement) => form.dataset.dirty === "1";
const turn = () => new Promise((r) => setTimeout(r, 0));

describe("unsaved changes: values against what was drawn or saved", () => {
  it("an event that changes no value is no change (autofill of nothing new, a redraw)", () => {
    const { form, name, on, pick, text } = drawForm();
    for (const el of [name, on, pick, text]) {
      send(el, "input");
      send(el, "change");
    }
    expect(changed(form)).toBe(false);
    expect(ui.hasUnsaved()).toBe(false);
    expect(ui.inSavedForm(name)).toBe(true);
  });

  it("a real change is one; putting the value back is none", () => {
    const { form, name, on, pick, text } = drawForm();
    name.value = "Sportello unico";
    send(name);
    expect(changed(form)).toBe(true);
    expect(ui.hasUnsaved()).toBe(true);
    expect(ui.inSavedForm(name)).toBe(false);
    name.value = "Sportello";
    send(name);
    expect(changed(form)).toBe(false);

    on.checked = false;
    send(on, "change");
    expect(changed(form)).toBe(true);
    on.checked = true;
    send(on, "change");
    expect(changed(form)).toBe(false);

    pick.value = "a";
    send(pick, "change");
    expect(changed(form)).toBe(true);
    pick.value = "b";
    send(pick, "change");
    expect(changed(form)).toBe(false);

    // Two fields changed, one put back: still changed.
    name.value = "x";
    send(name);
    text.value = "y";
    send(text);
    name.value = "Sportello";
    send(name);
    expect(changed(form)).toBe(true);
    text.value = "Buongiorno";
    send(text);
    expect(changed(form)).toBe(false);
  });

  it("a value filled in by a password manager is a change (the field must not be filled: see secretInput)", () => {
    const { form, name } = drawForm();
    name.value = "someone@example.org";
    send(name);
    send(name, "change");
    expect(changed(form)).toBe(true);
  });

  it("values the page sets right after guarding, in the same turn, are how it is drawn", async () => {
    const name = ui.h("input", { name: "name" });
    const form = ui.h("form", {}, name);
    document.body.append(form);
    ui.guardUnsaved(form);
    name.value = "Filled by the page";
    await turn();
    send(name);
    expect(changed(form)).toBe(false);
  });

  it("after saving, the saved values are the new start", () => {
    const { form, saved, name } = drawForm();
    name.value = "Sportello unico";
    send(name);
    expect(changed(form)).toBe(true);
    saved();
    expect(changed(form)).toBe(false);
    send(name);
    expect(changed(form)).toBe(false);
    name.value = "Sportello";
    send(name);
    expect(changed(form)).toBe(true);
  });

  it("a field drawn later starts from what it shows when it appears", async () => {
    const { form } = drawForm();
    await turn();
    const extra = ui.h("input", { name: "extra", value: "drawn later" });
    form.append(ui.h("div", {}, extra));
    await turn();
    send(extra);
    expect(changed(form)).toBe(false);
    extra.value = "typed";
    send(extra);
    expect(changed(form)).toBe(true);
    extra.value = "drawn later";
    send(extra);
    expect(changed(form)).toBe(false);
  });

  it("a change no field shows (a row added or removed) stays a change until saved", () => {
    const { form, saved, name } = drawForm();
    const rows = ui.h("div", { class: "rows" });
    form.append(rows);
    send(rows, "change");
    expect(changed(form)).toBe(true);
    send(name);
    expect(changed(form)).toBe(true);
    saved();
    expect(changed(form)).toBe(false);
  });

  it("a file chosen is a change until saved, also when the page reads it and empties the field", async () => {
    const { form, saved, name } = drawForm();
    const file = ui.h("input", { type: "file" });
    form.append(file);
    // Its empty value is how it was drawn.
    await turn();
    // The page's own listener runs first: it reads the file and empties the field (a logo is kept as a picture).
    file.addEventListener("change", () => (file.value = ""));
    send(file, "change");
    expect(changed(form)).toBe(true);
    send(name);
    expect(changed(form)).toBe(true);
    saved();
    expect(changed(form)).toBe(false);
  });

  it("markUnsaved (a draft put back into a page drawn again) stays a change until saved", () => {
    const { form, saved, name } = drawForm();
    ui.markUnsaved(name);
    expect(changed(form)).toBe(true);
    send(name);
    expect(changed(form)).toBe(true);
    saved();
    expect(changed(form)).toBe(false);
  });

  it('a field for a one-off action (data-unsaved="ignore") is no change', () => {
    const { form } = drawForm();
    const recipient = ui.h("input", { name: "to", "data-unsaved": "ignore" });
    form.append(recipient);
    recipient.value = "test@example.org";
    send(recipient);
    expect(changed(form)).toBe(false);
  });

  it("a form in a dialog that closed counts no more, also before the dialog leaves the page", async () => {
    const { form, name } = drawForm();
    const dlg = ui.modal("Add knowledge", form);
    name.value = "Sportello unico";
    send(name);
    expect(ui.hasUnsaved()).toBe(true);
    // Closed after its save (modal() removes it at its close event, a moment later): leaving asks nothing.
    dlg.removeAttribute("open");
    expect(ui.hasUnsaved()).toBe(false);
    const left = ui.mayLeave();
    expect(document.querySelectorAll("dialog")).toHaveLength(1);
    expect(await left).toBe(true);
    dlg.dispatchEvent(new Event("close"));
    expect(document.querySelectorAll("dialog")).toHaveLength(0);
  });

  it("a secret shown once is asked about while its dialog is open, and no more once it closed", async () => {
    const dlg = ui.modal("Signing secret", ui.h("div", { "data-uncopied": "Close without copying the key? It is not shown again." }));
    const kept = ui.mayLeave();
    const ask = [...document.querySelectorAll("dialog")].at(-1)!;
    expect(ask).not.toBe(dlg);
    expect(ask.textContent).toContain("Close without copying the key?");
    [...ask.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click();
    expect(await kept).toBe(false);
    // Closed after "Close anyway" (modal() removes it at its close event, a moment later): leaving asks nothing.
    dlg.removeAttribute("open");
    const left = ui.mayLeave();
    expect([...document.querySelectorAll("dialog")].filter((d) => d !== dlg && d.open)).toHaveLength(0);
    expect(await left).toBe(true);
  });

  it("recovery codes are asked about until they are said to be saved", async () => {
    const { recoveryCodesPanel } = await import("../static/admin/lib/signin.js");
    const panel = recoveryCodesPanel(["aaaa-bbbb-cccc"], "anna@example.org", () => {});
    document.body.append(panel);
    /** Whether the browser asks before the page is reloaded or closed. */
    const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    const saved = panel.querySelector("input[type=checkbox]");
    const say = (yes: boolean) => ((saved.checked = yes), saved.dispatchEvent(new Event("change")));
    expect(asks()).toBe(true);
    const left = ui.mayLeave();
    const ask = [...document.querySelectorAll("dialog")].at(-1)!;
    expect(ask.textContent).toContain("Close without saving the recovery codes?");
    [...ask.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click();
    expect(await left).toBe(false);
    say(true);
    expect(asks()).toBe(false);
    expect(await ui.mayLeave()).toBe(true);
    say(false);
    expect(asks()).toBe(true);
  });

  it("a dialog not of modal() that closed and stays may be shown again: its changed form and its secret still count", async () => {
    const { form, name } = drawForm();
    const dlg = document.createElement("dialog");
    dlg.setAttribute("open", "");
    dlg.append(form, ui.h("div", { "data-uncopied": "Close without copying the key? It is not shown again." }));
    document.body.append(dlg);
    name.value = "Sportello unico";
    send(name);
    dlg.removeAttribute("open");
    expect(ui.hasUnsaved()).toBe(true);
    const left = ui.mayLeave();
    const asked = () => [...document.querySelectorAll("dialog")].filter((d) => d !== dlg && d.open).at(-1)!;
    expect(asked().textContent).toContain("Leave without saving your changes?");
    [...asked().querySelectorAll("button")].find((b) => b.textContent === "Leave without saving")!.click();
    await turn();
    expect(asked().textContent).toContain("Close without copying the key?");
    [...asked().querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click();
    expect(await left).toBe(false);
  });

  it("offers Save on leaving only where the form's button saves, never where it sends", async () => {
    // happy-dom lays nothing out: every button counts as shown.
    const rects = HTMLElement.prototype.getClientRects;
    HTMLElement.prototype.getClientRects = function () {
      return [{ width: 1, height: 1 }] as unknown as DOMRectList;
    };
    try {
      const buttonsAsked = async (button: HTMLButtonElement) => {
        document.body.replaceChildren();
        const { form, name } = drawForm();
        form.append(button);
        name.value = "x";
        send(name);
        const left = ui.mayLeave();
        const ask = [...document.querySelectorAll("dialog")].at(-1)!;
        const texts = [...ask.querySelectorAll(".confirm button, .leave-choice button")].map((b) => b.textContent);
        [...ask.querySelectorAll("button")].find((b) => b.textContent === "Keep editing")!.click();
        expect(await left).toBe(false);
        return texts;
      };
      expect(await buttonsAsked(ui.h("button", { type: "submit", text: "Save" }))).toContain("Save");
      // A reply, an invitation: «Save» would send it.
      expect(await buttonsAsked(ui.h("button", { type: "submit", text: "Send" }))).not.toContain("Save");
      expect(await buttonsAsked(ui.h("button", { type: "submit", text: "Invite" }))).not.toContain("Save");
      // A button the save pattern draws saves, whatever it reads.
      expect(await buttonsAsked(ui.h("button", { type: "submit", text: "Save answer", "data-saves": "" }))).toContain("Save");
    } finally {
      HTMLElement.prototype.getClientRects = rects;
    }
  });

  it("guarding a form twice keeps one state and both saved() work", () => {
    const { form, name } = drawForm();
    const again = ui.guardUnsaved(form);
    name.value = "x";
    send(name);
    expect(changed(form)).toBe(true);
    again();
    expect(changed(form)).toBe(false);
  });

  it("leaving asks only when something changed, and agreeing clears it", async () => {
    const { form, name } = drawForm();
    send(name);
    expect(await ui.mayLeave()).toBe(true);
    expect(document.querySelector("dialog")).toBeNull();

    name.value = "x";
    send(name);
    const cancelled = ui.mayLeave();
    const ask = document.querySelector("dialog")!;
    expect(ask.textContent).toContain("Leave without saving your changes?");
    [...ask.querySelectorAll("button")].find((b) => b.textContent === "Keep editing")!.click();
    expect(await cancelled).toBe(false);
    expect(changed(form)).toBe(true);

    const agreed = ui.mayLeave();
    const again = [...document.querySelectorAll("dialog")].at(-1)!;
    [...again.querySelectorAll("button")].find((b) => b.textContent === "Leave without saving")!.click();
    expect(await agreed).toBe(true);
    expect(changed(form)).toBe(false);
  });
});

describe("a service's secret is not the person's sign-in", () => {
  it("secretInput is a password field password managers do not fill with a saved sign-in", () => {
    const el = ui.secretInput({ name: "clientSecret", autocomplete: "off", placeholder: "Client secret" });
    expect(el.type).toBe("password");
    expect(el.getAttribute("autocomplete")).toBe("new-password");
    expect(el.name).toBe("clientSecret");
    expect(el.placeholder).toBe("Client secret");
    for (const a of ["data-1p-ignore", "data-lpignore", "data-bwignore", "data-form-type"]) expect(el.hasAttribute(a), a).toBe(true);
  });

  it("NOT_SIGN_IN turns autofill off on the text field of a service (a client id before its secret)", () => {
    const el = ui.h("input", { ...ui.NOT_SIGN_IN, name: "clientId" });
    expect(el.getAttribute("autocomplete")).toBe("off");
    expect(el.getAttribute("data-lpignore")).toBe("true");
    expect(el.hasAttribute("data-1p-ignore")).toBe(true);
  });
});
