// @vitest-environment happy-dom
/**
 * Console (1.0.55): every save says what it did (lib/saving.js). With nothing changed the button reads «No changes» and a
 * press sends nothing and says so; a change makes it «Save» with «Unsaved changes» beside it; a save that worked shows
 * «Saved at …» by the button and «Saved» at the bottom of the window; a failed save keeps the form changed. What is typed
 * while a save runs stays unsaved, and leaving during a save waits for it and sends nothing twice. Runs on happy-dom, in
 * English.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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

/**
 * A page form saved as the views save it (busySubmit, the guard's function, saved(), errorNotice on a failure), with a
 * server whose answer the test gives: `answer()` ends the save running, `answer(error)` refuses it. `sent` holds the
 * bodies sent.
 */
function drawSaving() {
  const name = ui.h("input", { name: "name", value: "Sportello" });
  const button = ui.h("button", { class: "btn primary", type: "submit", text: "Save" });
  const msg = ui.h("div");
  const sent: Array<{ name: string }> = [];
  let ends: Array<(error?: Error) => void> = [];
  const answer = (error?: Error) => {
    const [end, ...rest] = ends;
    ends = rest;
    end(error);
  };
  let bar: any;
  let clean: () => boolean = () => true;
  const form = ui.h(
    "form",
    {
      onsubmit: (e: Event) =>
        ui.busySubmit(e, async () => {
          try {
            sent.push({ name: name.value });
            await new Promise<void>((resolve, reject) => ends.push((error) => (error ? reject(error) : resolve())));
            clean();
            msg.replaceChildren();
            bar.saved();
          } catch (err) {
            msg.replaceChildren(ui.notice((err as Error).message, true));
          }
        }),
    },
    name,
  );
  bar = formLib.saveBar(form, button, { msg });
  form.append(bar.el);
  document.body.append(form);
  clean = ui.guardUnsaved(form);
  const status = bar.el.querySelector(".save-status") as HTMLElement;
  const type = (value: string) => {
    name.value = value;
    send(name);
  };
  return { form, name, button, status, msg, sent, answer, type };
}
/** Until the save running has ended and the page has drawn its state. */
const ended = async () => {
  for (let i = 0; i < 5; i++) await turn();
};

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

  it("a failed save leaves the form changed, its text and «Save» as they were, with the reason", async () => {
    const { form, name, button, status, msg, sent, answer, type } = drawSaving();
    await turn();
    type("Ufficio");
    await turn();
    button.click();
    expect(sent).toEqual([{ name: "Ufficio" }]);
    expect(button.textContent).toBe("Saving…");
    answer(new Error("The server refused it."));
    await ended();
    expect(msg.textContent).toBe("The server refused it.");
    expect(name.value).toBe("Ufficio");
    expect(form.dataset.dirty).toBe("1");
    expect(status.textContent).toBe("Unsaved changes");
    expect(button.textContent).toBe("Save");
    expect(ui.hasUnsaved()).toBe(true);
    // Pressed again, it sends again.
    button.click();
    expect(sent).toHaveLength(2);
    answer();
    await ended();
    expect(form.dataset.dirty).toBeUndefined();
    expect(status.textContent).toBe(`Saved at ${saving.clock()}`);
  });

  it("what is typed while a save runs stays unsaved: the save keeps only what it sent as saved", async () => {
    const { form, button, status, sent, answer, type } = drawSaving();
    await turn();
    type("100");
    button.click();
    // Typed while the server has not answered yet.
    type("200");
    answer();
    await ended();
    expect(sent).toEqual([{ name: "100" }]);
    expect(form.dataset.dirty).toBe("1");
    expect(status.textContent).toBe("Unsaved changes");
    expect(button.textContent).toBe("Save");
    expect(ui.hasUnsaved()).toBe(true);
    // Put back to what was saved: nothing is unsaved.
    type("100");
    await turn();
    expect(form.dataset.dirty).toBeUndefined();
    expect(button.textContent).toBe("No changes");
  });

  it("a change no event told of (a browser's autofill) is saved, not refused as «No changes», and leaving asks", async () => {
    const { button, name, sent, answer } = drawSaving();
    await turn();
    expect(button.textContent).toBe("No changes");
    name.value = "Sportello unico";
    expect(ui.hasUnsaved()).toBe(true);
    button.click();
    expect(sent).toEqual([{ name: "Sportello unico" }]);
    answer();
    await ended();
    expect(ui.hasUnsaved()).toBe(false);
  });

  it("the save line stays silent when the view's own notice says the save (saved(text, { said: true }))", async () => {
    const { name, bar, clean, status } = drawForm();
    await turn();
    name.value = "Ufficio";
    send(name);
    await turn();
    expect(status.hasAttribute("aria-live")).toBe(false);
    clean();
    bar.saved(undefined, { said: true });
    expect(status.textContent).toBe(`Saved at ${saving.clock()}`);
    expect(status.getAttribute("aria-live")).toBe("off");
    // The next change is read out again.
    name.value = "Ufficio relazioni";
    send(name);
    await turn();
    expect(status.textContent).toBe("Unsaved changes");
    expect(status.hasAttribute("aria-live")).toBe(false);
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

describe("leaving while a save runs", () => {
  it("waits for the save, asks nothing once it worked and sends nothing again", async () => {
    const { button, sent, answer, type } = drawSaving();
    await turn();
    type("Ufficio");
    button.click();
    const left = ui.mayLeave();
    await turn();
    // No question while the save runs: leaving waits for its answer.
    expect(document.querySelector("dialog[open]")).toBeNull();
    answer();
    expect(await left).toBe(true);
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(sent).toEqual([{ name: "Ufficio" }]);
  });

  it("a save that takes long says «Still saving…» at once, and leaves by itself once it worked, sending nothing again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { button, sent, answer, type } = drawSaving();
      await vi.advanceTimersByTimeAsync(0);
      type("Ufficio");
      button.click();
      const left = ui.mayLeave();
      // Half a second without an answer: the page says why it does not change yet.
      await vi.advanceTimersByTimeAsync(500);
      const wait = document.querySelector("dialog[open]")!;
      expect(wait.textContent).toContain("Still saving…");
      expect(wait.textContent).toContain("The page changes once it is saved.");
      // The save works: the question goes by itself, and nothing is asked or sent again.
      answer();
      await vi.advanceTimersByTimeAsync(0);
      expect(await left).toBe(true);
      expect(wait.hasAttribute("open")).toBe(false);
      expect(sent).toEqual([{ name: "Ufficio" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a save without an answer: «Leave without saving» leaves without waiting, «Keep editing» stays", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { button, type } = drawSaving();
      await vi.advanceTimersByTimeAsync(0);
      type("Ufficio");
      button.click();
      let left = ui.mayLeave();
      await vi.advanceTimersByTimeAsync(500);
      [...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent === "Keep editing")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(await left).toBe(false);
      left = ui.mayLeave();
      await vi.advanceTimersByTimeAsync(500);
      [...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent === "Leave without saving")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      // The save still has no answer: leaving did not wait for it, and asks nothing more.
      expect(await left).toBe(true);
      expect(document.querySelector("dialog[open]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("«Save» in the question, its save without an answer: «Still saving…» comes, and «Keep editing» stays", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const rects = HTMLElement.prototype.getClientRects;
    HTMLElement.prototype.getClientRects = function () {
      return [{ width: 1, height: 1 }] as unknown as DOMRectList;
    };
    try {
      const { sent, type } = drawSaving();
      await vi.advanceTimersByTimeAsync(0);
      type("Ufficio");
      const left = ui.mayLeave();
      await vi.advanceTimersByTimeAsync(0);
      [...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent === "Save")!.click();
      await vi.advanceTimersByTimeAsync(500);
      expect(sent).toEqual([{ name: "Ufficio" }]);
      const wait = [...document.querySelectorAll("dialog[open]")].at(-1)!;
      expect(wait.textContent).toContain("Still saving…");
      [...wait.querySelectorAll("button")].find((b) => b.textContent === "Keep editing")!.click();
      // Never held for good: the page stays, the save still running.
      expect(await left).toBe(false);
    } finally {
      HTMLElement.prototype.getClientRects = rects;
      vi.useRealTimers();
    }
  });

  it("a save that fails meanwhile keeps the page, and asks", async () => {
    const { button, msg, sent, answer, type } = drawSaving();
    await turn();
    type("Ufficio");
    button.click();
    const left = ui.mayLeave();
    // Nothing asked while the save runs: what it does decides.
    await turn();
    expect(document.querySelector("dialog[open]")).toBeNull();
    answer(new Error("The server refused it."));
    await ended();
    const ask = document.querySelector("dialog[open]")!;
    expect(ask.textContent).toContain("Save your changes before leaving?");
    [...ask.querySelectorAll("button")].find((b) => b.textContent === "Keep editing")!.click();
    expect(await left).toBe(false);
    expect(msg.textContent).toBe("The server refused it.");
    expect(sent).toHaveLength(1);
  });

  it("what was typed while it saved is asked about, and «Save» sends that once, never what was saved again", async () => {
    // happy-dom lays nothing out: every button counts as shown.
    const rects = HTMLElement.prototype.getClientRects;
    HTMLElement.prototype.getClientRects = function () {
      return [{ width: 1, height: 1 }] as unknown as DOMRectList;
    };
    try {
      const { form, button, sent, answer, type } = drawSaving();
      await turn();
      type("100");
      button.click();
      type("200");
      const left = ui.mayLeave();
      answer();
      await ended();
      const ask = document.querySelector("dialog[open]")!;
      expect(ask.textContent).toContain("Save your changes before leaving?");
      [...ask.querySelectorAll("button")].find((b) => b.textContent === "Save")!.click();
      await ended();
      expect(sent).toEqual([{ name: "100" }, { name: "200" }]);
      answer();
      expect(await left).toBe(true);
      expect(form.dataset.dirty).toBeUndefined();
      expect(sent).toHaveLength(2);
    } finally {
      HTMLElement.prototype.getClientRects = rects;
    }
  });
});

describe("forms that send, dialogs, and what a save says", () => {
  it("a reply sent (Send, not Save) and emptied leaves nothing unsaved: leaving asks nothing", async () => {
    const box = ui.h("textarea", { name: "reply" });
    const button = ui.h("button", { class: "btn primary", type: "submit", text: "Send" });
    let clean: () => boolean = () => true;
    let ends: Array<() => void> = [];
    const form = ui.h(
      "form",
      {
        onsubmit: (e: Event) =>
          ui.busySubmit(e, async () => {
            const text = box.value;
            // As the Inbox does: the box is emptied at once, and marked as drawn.
            box.value = "";
            send(box);
            clean();
            await new Promise<void>((resolve) => ends.push(resolve));
            expect(text).toBe("Buongiorno");
          }),
      },
      box,
      button,
    );
    document.body.append(form);
    clean = ui.guardUnsaved(form);
    await turn();
    box.value = "Buongiorno";
    send(box);
    expect(ui.hasUnsaved()).toBe(true);
    button.click();
    await turn();
    ends.forEach((end) => end());
    ends = [];
    await turn();
    expect(form.dataset.dirty).toBeUndefined();
    expect(ui.hasUnsaved()).toBe(false);
    expect(await ui.mayLeave()).toBe(true);
    expect(document.querySelector("dialog[open]")).toBeNull();
  });

  it("a dialog's form holds off changes while it saves (it closes once saved): text read-only, a box not ticked, then open again", async () => {
    const name = ui.h("input", { name: "name", value: "Sportello" });
    const box = ui.h("input", { type: "checkbox", name: "on" });
    const button = ui.h("button", { class: "btn primary", type: "submit", text: "Save" });
    let end: () => void = () => {};
    const form = ui.h("form", { onsubmit: (e: Event) => ui.busySubmit(e, () => new Promise<void>((resolve) => (end = resolve))) }, name, box, button);
    const dlg = ui.modal("Edit", form);
    ui.guardUnsaved(form);
    await turn();
    expect(dlg.hasAttribute("open")).toBe(true);
    button.click();
    await turn();
    expect(name.readOnly).toBe(true);
    box.click();
    expect(box.checked).toBe(false);
    expect(form.getAttribute("aria-busy")).toBe("true");
    end();
    await ended();
    expect(name.readOnly).toBe(false);
    box.click();
    expect(box.checked).toBe(true);
    expect(form.hasAttribute("aria-busy")).toBe(false);
    dlg.close();
  });

  it("leaving a dialog whose plain «Save» (formActions) is saving waits for it: «Still saving…», then nothing asked once saved", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const name = ui.h("input", { name: "name", value: "Sportello" });
      const button = ui.h("button", { class: "btn primary", type: "submit", text: "Save" });
      const sent: string[] = [];
      let end: () => void = () => {};
      let clean: () => boolean = () => true;
      const form = ui.h(
        "form",
        {
          onsubmit: (e: Event) =>
            ui.busySubmit(e, async () => {
              sent.push(name.value);
              await new Promise<void>((resolve) => (end = resolve));
              clean();
            }),
        },
        name,
        ui.formActions(button),
      );
      const dlg = ui.modal("Edit", form);
      clean = ui.guardUnsaved(form);
      await vi.advanceTimersByTimeAsync(0);
      name.value = "Ufficio";
      send(name);
      button.click();
      // The button reads «Saving…» now: the save is still the form's save, so leaving waits for it.
      expect(button.textContent).toBe("Saving…");
      const left = ui.mayLeave(dlg);
      await vi.advanceTimersByTimeAsync(500);
      const wait = [...document.querySelectorAll("dialog[open]")].at(-1)!;
      expect(wait).not.toBe(dlg);
      expect(wait.textContent).toContain("Still saving…");
      expect(wait.textContent).not.toContain("Leave without saving your changes?");
      end();
      await vi.advanceTimersByTimeAsync(0);
      expect(await left).toBe(true);
      expect(sent).toEqual(["Ufficio"]);
      dlg.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaving during a Create waits for it too (no duplicate made by leaving and creating again); a Send running is not waited for", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const draw = (label: string) => {
        const name = ui.h("input", { name: "name" });
        const button = ui.h("button", { class: "btn primary", type: "submit", text: label });
        const runs: Array<() => void> = [];
        const form = ui.h("form", { onsubmit: (e: Event) => ui.busySubmit(e, () => new Promise<void>((resolve) => runs.push(resolve))) }, name, ui.formActions(button));
        return { name, button, runs, form };
      };
      const create = draw("Create");
      const dlg = ui.modal("New", create.form);
      ui.guardUnsaved(create.form);
      await vi.advanceTimersByTimeAsync(0);
      create.name.value = "Sportello";
      send(create.name);
      create.button.click();
      let left = ui.mayLeave(dlg);
      await vi.advanceTimersByTimeAsync(500);
      const wait = [...document.querySelectorAll("dialog[open]")].at(-1)!;
      expect(wait).not.toBe(dlg);
      expect(wait.textContent).toContain("Still saving…");
      [...wait.querySelectorAll("button")].find((b) => b.textContent === "Keep editing")!.click();
      expect(await left).toBe(false);
      create.runs.forEach((end) => end());
      await vi.advanceTimersByTimeAsync(0);
      dlg.close();

      // A reply sent and emptied: leaving while it is still on its way asks nothing and waits for nothing.
      const reply = draw("Send");
      let clean: () => boolean = () => true;
      reply.form.addEventListener("submit", () => ((reply.name.value = ""), send(reply.name), clean()));
      document.body.append(reply.form);
      clean = ui.guardUnsaved(reply.form);
      await vi.advanceTimersByTimeAsync(0);
      reply.name.value = "Buongiorno";
      send(reply.name);
      reply.button.click();
      expect(reply.runs).toHaveLength(1);
      left = ui.mayLeave();
      await vi.advanceTimersByTimeAsync(0);
      expect(await left).toBe(true);
      expect(document.querySelector("dialog[open]")).toBeNull();
      reply.runs.forEach((end) => end());
    } finally {
      vi.useRealTimers();
    }
  });

  it("a dialog's form with a save bar stays open after its save, so typing goes on while it saves; the save's own words come first", async () => {
    const name = ui.h("input", { name: "name", value: "Sportello" });
    const button = ui.h("button", { class: "btn primary", type: "submit", text: "Save answer" });
    let end: () => void = () => {};
    let bar: any;
    const form = ui.h(
      "form",
      {
        onsubmit: (e: Event) =>
          ui.busySubmit(e, async () => {
            await new Promise<void>((resolve) => (end = resolve));
            bar.saved("Verified answer saved.");
          }),
      },
      name,
    );
    bar = formLib.saveBar(form, button, { create: true, staysOpen: true });
    form.append(bar.el);
    const dlg = ui.modal("Answers", form);
    ui.guardUnsaved(form);
    await turn();
    button.click();
    await turn();
    expect(name.readOnly).toBe(false);
    expect(form.hasAttribute("aria-busy")).toBe(false);
    name.value = "Sportello unico";
    send(name);
    end();
    await ended();
    expect(saving.toastText()).toBe("Verified answer saved. Changes made since are not saved yet.");
    expect(form.dataset.dirty).toBeTruthy();
    dlg.close();

    // A save bar alone does not keep a dialog's form open to typing: one that closes once saved still holds.
    const other = ui.h("input", { name: "other" });
    const closes = ui.h("form", { onsubmit: (e: Event) => ui.busySubmit(e, () => new Promise<void>((resolve) => (end = resolve))) }, other);
    const otherBar = formLib.saveBar(closes, ui.h("button", { class: "btn primary", type: "submit", text: "Save" }), { create: true });
    closes.append(otherBar.el);
    const dlg2 = ui.modal("Edit", closes);
    ui.guardUnsaved(closes);
    await turn();
    (closes.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    await turn();
    expect(other.readOnly).toBe(true);
    end();
    await ended();
    expect(other.readOnly).toBe(false);
    dlg2.close();
  });

  it("a save that leaves a change made meanwhile says so out loud, the status line staying «Unsaved changes»", async () => {
    const { button, answer, type, status } = drawSaving() as any;
    await turn();
    type("100");
    button.click();
    type("200");
    answer();
    await ended();
    expect(status.textContent).toBe("Unsaved changes");
    expect(saving.toastText()).toBe("Saved. Changes made since are not saved yet.");
    await new Promise((r) => setTimeout(r, 150));
    expect(document.querySelector('[role="status"][aria-live="polite"]')?.textContent).toBe("Saved. Changes made since are not saved yet.");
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

  it("lives in the open modal dialog, where its button works, gives the focus back, and goes back to the page with the dialog", async () => {
    // happy-dom knows no :modal: a dialog opened with showModal() counts as one, as in a browser.
    const matches = Element.prototype.matches;
    const modals = new WeakSet<Element>();
    Element.prototype.matches = function (this: Element, selector: string) {
      return selector === ":modal" ? modals.has(this) && this.hasAttribute("open") : matches.call(this, selector);
    };
    try {
      const back = ui.h("button", { type: "button", text: "Close the conversation" });
      const dlg = ui.h("dialog", {}, back) as HTMLDialogElement;
      document.body.append(dlg);
      dlg.showModal();
      modals.add(dlg);
      let runs = 0;
      saving.toast("Answer saved", { action: { label: "See the answer", run: () => runs++ } });
      const action = document.querySelector(".toast-action") as HTMLButtonElement;
      expect(dlg.contains(action)).toBe(true);
      back.focus();
      action.focus();
      action.click();
      expect(runs).toBe(1);
      expect(document.activeElement).toBe(back);
      // Shown when the dialog closes: it stays, on the page.
      saving.toast("Saved");
      expect(dlg.contains(document.querySelector(".toast-host"))).toBe(true);
      dlg.close();
      await turn();
      expect(document.querySelector(".toast-host")?.parentNode).toBe(document.body);
      expect(saving.toastText()).toBe("Saved");
    } finally {
      Element.prototype.matches = matches;
    }
  });

  it("closes with its button, which has a name", () => {
    saving.toast("Saved");
    const close = document.querySelector(".toast-close") as HTMLButtonElement;
    expect(close.getAttribute("aria-label")).toBe("Close");
    close.click();
    expect(saving.toastText()).toBe("");
  });

  describe("one that says how something went, which the person no longer waited for", () => {
    const press = (what: string) => (document.querySelector(what) as HTMLButtonElement).click();
    /** The page in front, or behind another tab. */
    const inFront = (yes: boolean) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => !yes });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    beforeEach(() => {
      // Nothing left of the test before.
      if (saving.toastText()) press(".toast-close");
      expect(saving.toastText()).toBe("");
      vi.useFakeTimers();
    });
    afterEach(() => {
      Reflect.deleteProperty(document, "hidden");
      vi.useRealTimers();
    });

    it("«closed»: stays until it is closed, also with the page left or a form changed; another message only borrows its place", () => {
      saving.toast("2 of 3 files read", { until: "closed" });
      vi.advanceTimersByTime(60_000);
      saving.leaveToast();
      for (const event of ["mouseenter", "mouseleave", "focusout"]) document.querySelector(".toast-host")!.dispatchEvent(new Event(event));
      vi.advanceTimersByTime(60_000);
      expect(saving.toastText()).toBe("2 of 3 files read");
      saving.toast("Saved");
      expect(saving.toastText()).toBe("Saved");
      vi.advanceTimersByTime(5_000);
      expect(saving.toastText()).toBe("2 of 3 files read");
      press(".toast-close");
      expect(saving.toastText()).toBe("");
    });

    it("«closed»: two of them are both read, the last one first", () => {
      saving.toast("First upload", { until: "closed" });
      saving.toast("Second upload", { until: "closed" });
      expect(saving.toastText()).toBe("Second upload");
      press(".toast-close");
      expect(saving.toastText()).toBe("First upload");
      press(".toast-close");
      expect(saving.toastText()).toBe("");
    });

    it("«closed»: never keeps an alert waiting, whichever came first", () => {
      const gone: string[] = [];
      saving.toast("2 of 3 files read", { until: "closed" });
      saving.toast("A new request", { onGone: () => gone.push("first") });
      expect(saving.toastText()).toBe("A new request");
      vi.advanceTimersByTime(5_000);
      expect([saving.toastText(), gone]).toEqual(["2 of 3 files read", ["first"]]);
      press(".toast-close");
      saving.toast("Another request", { onGone: () => gone.push("second") });
      saving.toast("Upload failed", { until: "closed" });
      expect(saving.toastText()).toBe("Another request");
      vi.advanceTimersByTime(5_000);
      expect([saving.toastText(), gone]).toEqual(["Upload failed", ["first", "second"]]);
      press(".toast-close");
      // An alert that waits already behind another message goes before it too.
      saving.toast("Saved");
      saving.toast("A third request", { onGone: () => gone.push("third") });
      saving.toast("Upload failed", { until: "closed" });
      vi.advanceTimersByTime(5_000);
      expect(saving.toastText()).toBe("A third request");
      vi.advanceTimersByTime(5_000);
      expect([saving.toastText(), gone.length]).toEqual(["Upload failed", 3]);
      press(".toast-close");
      expect(saving.toastText()).toBe("");
    });

    it("goes with the person: nothing of it is left for who signs in next", async () => {
      const { forgetKept } = await import("../static/admin/lib/session.js");
      saving.toast("First upload", { until: "closed" });
      saving.toast("Second upload", { until: "closed" });
      forgetKept();
      expect(saving.toastText()).toBe("");
      saving.toast("Saved");
      vi.advanceTimersByTime(5_000);
      expect(saving.toastText()).toBe("");
    });

    it("«seen»: its time starts with the page in front, and starts again when the page comes back", () => {
      inFront(false);
      saving.toast("3 of 3 files read", { until: "seen" });
      vi.advanceTimersByTime(60_000);
      expect(saving.toastText()).toBe("3 of 3 files read");
      inFront(true);
      vi.advanceTimersByTime(3_000);
      inFront(false);
      vi.advanceTimersByTime(60_000);
      expect(saving.toastText()).toBe("3 of 3 files read");
      inFront(true);
      vi.advanceTimersByTime(5_000);
      expect(saving.toastText()).toBe("");
    });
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

  it("what scrolls keeps a sticky bar's height free, so a field reached with Tab is never under it (form.css)", async () => {
    const observed: Array<[() => void, Element]> = [];
    const real = (globalThis as any).ResizeObserver;
    (globalThis as any).ResizeObserver = class {
      constructor(private run: () => void) {}
      observe(el: Element) {
        observed.push([this.run, el]);
      }
    };
    try {
      const button = ui.h("button", { class: "btn primary", type: "submit", text: "Save" });
      const row = ui.formActions(button);
      const dlg = ui.modal("Edit", ui.h("form", {}, ui.h("input", { name: "name" }), row));
      const page = ui.h("form", {}, ui.h("input", { name: "title" }));
      const bar = formLib.saveBar(page, ui.h("button", { class: "btn primary", type: "submit", text: "Save" }));
      page.append(bar.el);
      document.body.append(page);
      expect(observed.map(([, el]) => el)).toEqual([row, bar.el]);
      row.getBoundingClientRect = () => ({ height: 68.4 }) as DOMRect;
      bar.el.getBoundingClientRect = () => ({ height: 73 }) as DOMRect;
      for (const [run] of observed) run();
      // The dialog's body keeps its row's height; the page keeps its bar's.
      expect((dlg.querySelector(".dlg-body") as HTMLElement).style.getPropertyValue("--sticky-foot-h")).toBe("69px");
      expect(document.documentElement.style.getPropertyValue("--sticky-foot-h")).toBe("73px");
      // A bar that does not stick (sticky: false) leaves the page as it is.
      formLib.saveBar(ui.h("form"), ui.h("button", { type: "submit", text: "Save" }), { sticky: false });
      expect(observed).toHaveLength(2);
      dlg.close();
    } finally {
      (globalThis as any).ResizeObserver = real;
      document.documentElement.style.removeProperty("--sticky-foot-h");
    }
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const css = readFileSync(join(import.meta.dirname, "..", "static", "admin", "form.css"), "utf8");
    expect(css).toContain("html:has(.save-bar.sticky){scroll-padding-bottom:calc(var(--sticky-foot-h,4.5rem) + var(--space-2))}");
    expect(css).toMatch(/:where\(\.dlg-body:has\(\.form-actions[^)]*\)\)\{scroll-padding-bottom:calc\(var\(--sticky-foot-h,4\.5rem\) \+ var\(--space-2\)\)\}/);
  });

  it("a page with two sticky bars keeps the taller one's height free, whichever changed last; a dialog's bar counts only there", () => {
    const observed: Array<[() => void, Element]> = [];
    const real = (globalThis as any).ResizeObserver;
    (globalThis as any).ResizeObserver = class {
      constructor(private run: () => void) {}
      observe(el: Element) {
        observed.push([this.run, el]);
      }
    };
    try {
      // Team: Passwords and single sign-on, each a card with its own sticky bar.
      const drawCard = (height: number) => {
        const form = ui.h("form", {}, ui.h("input", { name: "x" }));
        const bar = formLib.saveBar(form, ui.h("button", { class: "btn primary", type: "submit", text: "Save" }));
        form.append(bar.el);
        document.body.append(form);
        bar.el.getBoundingClientRect = () => ({ height }) as DOMRect;
        return bar.el as HTMLElement;
      };
      const passwords = drawCard(120);
      const sso = drawCard(73);
      const row = ui.formActions(ui.h("button", { class: "btn primary", type: "submit", text: "Save" }));
      const dlg = ui.modal("Edit", ui.h("form", {}, ui.h("input", { name: "name" }), row));
      row.getBoundingClientRect = () => ({ height: 200 }) as DOMRect;
      const fire = (el: Element) => observed.find(([, o]) => o === el)?.[0]();
      const page = () => document.documentElement.style.getPropertyValue("--sticky-foot-h");
      // The taller bar (a failed save's notice in it), then the shorter one changing last: the taller one's height stays.
      fire(passwords);
      fire(sso);
      expect(page()).toBe("120px");
      // The dialog's row is kept free in the dialog, and does not count for the page.
      fire(row);
      expect((dlg.querySelector(".dlg-body") as HTMLElement).style.getPropertyValue("--sticky-foot-h")).toBe("200px");
      fire(sso);
      expect(page()).toBe("120px");
      // Its notice gone, that bar is short again: the other one is the tallest now.
      passwords.getBoundingClientRect = () => ({ height: 50 }) as DOMRect;
      fire(passwords);
      expect(page()).toBe("73px");
      dlg.close();
    } finally {
      (globalThis as any).ResizeObserver = real;
      document.documentElement.style.removeProperty("--sticky-foot-h");
    }
  });
});
