// @vitest-environment happy-dom
/**
 * Console (1.0.55): every save says what it did (lib/saving.js). With nothing changed the button reads «No changes» and a
 * press sends nothing and says so; a change makes it «Save» with «Unsaved changes» beside it; a save that worked shows
 * «Saved at …» by the button and «Saved» at the bottom of the window; a failed save keeps the form changed. Runs on
 * happy-dom, in English.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

let ui: any;
let saving: any;
let formLib: any;

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  ui = await import("../static/admin/lib/ui.js");
  saving = await import("../static/admin/lib/saving.js");
  formLib = await import("../static/admin/lib/form.js");
});
beforeEach(() => {
  document.body.replaceChildren();
});

const turn = () => new Promise((r) => setTimeout(r, 0));
const send = (el: Element, type = "input") => el.dispatchEvent(new Event(type, { bubbles: true }));

/** A page form with a name field and a save bar, guarded as the views do; counts the submits that got through. */
function drawForm(options: Record<string, unknown> = {}, guard = true) {
  const name = ui.h("input", { name: "name", value: "Sportello" });
  const button = ui.h("button", { class: "btn primary", type: "submit", text: "Save" });
  const submits: number[] = [];
  const form = ui.h("form", { onsubmit: (e: Event) => (e.preventDefault(), submits.push(1)) }, name);
  const bar = formLib.saveBar(form, button, options);
  form.append(bar.el);
  document.body.append(form);
  const clean = guard ? ui.guardUnsaved(form) : () => {};
  const status = bar.el.querySelector(".save-status") as HTMLElement;
  return { form, name, button, bar, clean, status, submits };
}

describe("save state by the button", () => {
  it("with nothing changed the button says so and a press sends nothing", async () => {
    const { button, status, submits } = drawForm();
    await turn();
    expect(button.textContent).toBe("No changes");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.classList.contains("save-idle")).toBe(true);
    expect(button.classList.contains("primary")).toBe(false);
    // Still focusable: aria-disabled, not disabled.
    expect(button.disabled).toBe(false);
    expect(status.hidden).toBe(true);
    button.click();
    expect(submits.length).toBe(0);
    expect(saving.toastText()).toBe("No changes to save.");
  });

  it("a change makes it «Save» with «Unsaved changes»; putting it back undoes both", async () => {
    const { name, button, status, submits } = drawForm();
    await turn();
    name.value = "Sportello unico";
    send(name);
    await turn();
    expect(button.textContent).toBe("Save");
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(button.classList.contains("primary")).toBe(true);
    expect(status.textContent).toBe("Unsaved changes");
    expect(status.dataset.state).toBe("unsaved");
    expect(status.hidden).toBe(false);
    expect(status.getAttribute("role")).toBe("status");
    button.click();
    expect(submits.length).toBe(1);

    name.value = "Sportello";
    send(name);
    await turn();
    expect(button.textContent).toBe("No changes");
    expect(status.hidden).toBe(true);
  });

  it("a save that worked says «Saved at …» by the button and «Saved» at the bottom", async () => {
    const { name, button, bar, clean, status } = drawForm();
    await turn();
    name.value = "Ufficio";
    send(name);
    await turn();
    clean();
    bar.saved();
    await turn();
    expect(status.dataset.state).toBe("saved");
    expect(status.textContent).toBe(`Saved at ${saving.clock()}`);
    expect(button.textContent).toBe("No changes");
    expect(saving.toastText()).toBe("Saved.");
    // The next change says unsaved again.
    name.value = "Ufficio relazioni";
    send(name);
    await turn();
    expect(status.textContent).toBe("Unsaved changes");
  });

  it("a failed save leaves the form changed, its text and «Save» as they were", async () => {
    const { name, button, status } = drawForm();
    await turn();
    name.value = "Ufficio";
    send(name);
    await turn();
    // The view shows errorNotice and calls neither the guard's function nor saved().
    expect(name.value).toBe("Ufficio");
    expect(status.textContent).toBe("Unsaved changes");
    expect(button.textContent).toBe("Save");
  });

  it("a page drawn again after its save still says when (savedAt)", async () => {
    const at = new Date(2026, 11, 21, 15, 32);
    const { status } = drawForm({ savedAt: at });
    await turn();
    expect(status.textContent).toBe(`Saved at ${saving.clock(at)}`);
  });

  it("a form that creates something can always be sent: only the status changes", async () => {
    const { name, button, status, submits } = drawForm({ create: true });
    await turn();
    expect(button.textContent).toBe("Save");
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    button.click();
    expect(submits.length).toBe(1);
    name.value = "Nuovo";
    send(name);
    await turn();
    expect(status.textContent).toBe("Unsaved changes");
    expect(button.textContent).toBe("Save");
  });

  it("a form not watched for changes keeps its button as it is", async () => {
    const { button, submits } = drawForm({}, false);
    await turn();
    expect(button.textContent).toBe("Save");
    button.click();
    expect(submits.length).toBe(1);
  });

  it("the bar stays in view by default; sticky: false for a bar inside a dialog", () => {
    expect(drawForm().bar.el.classList.contains("sticky")).toBe(true);
    expect(drawForm({ sticky: false }).bar.el.classList.contains("sticky")).toBe(false);
  });
});

describe("toast", () => {
  it("shows the text, replaces the one shown and runs its action once", () => {
    let runs = 0;
    saving.toast("First");
    saving.toast("Answer saved", { action: { label: "See the answer", run: () => runs++ } });
    expect(saving.toastText()).toBe("Answer saved");
    expect(document.querySelectorAll(".toast").length).toBe(1);
    (document.querySelector(".toast-action") as HTMLButtonElement).click();
    expect(runs).toBe(1);
    expect(saving.toastText()).toBe("");
  });

  it("closes with its button, which has a name", () => {
    saving.toast("Saved");
    const close = document.querySelector(".toast-close") as HTMLButtonElement;
    expect(close.getAttribute("aria-label")).toBe("Close");
    close.click();
    expect(saving.toastText()).toBe("");
  });

  it("a warning is marked as one", () => {
    saving.toast("No assistant reads it yet", { tone: "warn" });
    expect(document.querySelector(".toast")?.getAttribute("data-tone")).toBe("warn");
  });
});

describe("while a save runs, and in a dialog's actions", () => {
  it("a Save button reads «Saving…» until its save ends, and a second press meanwhile runs nothing", async () => {
    const button = ui.h("button", { type: "submit", text: "Save" });
    document.body.append(button);
    let release: () => void = () => {};
    let runs = 0;
    const running = ui.busy(button, () => {
      runs++;
      return new Promise<void>((r) => (release = r));
    });
    expect(button.textContent).toBe("Saving…");
    expect(button.getAttribute("aria-busy")).toBe("true");
    await ui.busy(button, async () => runs++);
    expect(runs).toBe(1);
    release();
    await running;
    expect(button.textContent).toBe("Save");
    expect(button.hasAttribute("aria-busy")).toBe(false);
  });

  it("other buttons keep their text while busy", async () => {
    const button = ui.h("button", { type: "submit", text: "Create" });
    let seen = "";
    await ui.busy(button, async () => (seen = button.textContent));
    expect(seen).toBe("Create");
  });

  it("a dialog's actions carry «Unsaved changes», shown by the form's mark (form.css)", () => {
    const row = ui.formActions(ui.h("button", { class: "btn primary", type: "submit", text: "Save" }));
    const status = row.querySelector(".save-status");
    expect(status?.textContent).toBe("Unsaved changes");
    expect(status?.getAttribute("data-state")).toBe("unsaved");
    expect([...row.children].map((c: Element) => c.textContent)).toEqual(["Unsaved changes", "Cancel", "Save"]);
  });
});
