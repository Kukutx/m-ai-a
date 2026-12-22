// @vitest-environment happy-dom
/**
 * The console's Help panel and notice of what changed (static/admin/lib/help.js, 1.0.55), on happy-dom, in English:
 * whoever signs in next (after signing out, switching organization or another person's session) gets an empty panel,
 * never the last person's question and answer; the Help buttons say whether it is open; the focus moves into it and
 * back; on a phone the page under it is inert; closing or reading the notice leaves the focus on the page.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

type Pending = { url: string; body: unknown; answer: (status: number, json?: unknown) => void };

let help: any;
let session: any;
let sent: Pending[] = [];
/** Every request the page sent, answered at once or not: its method, address and body. */
let requests: { method: string; url: string; body: unknown }[] = [];
/** Requests answered at once, by path; the others wait for the test. */
let auto: Record<string, unknown> = {};
let phone = false;
const phoneListeners: (() => void)[] = [];

const PART = { id: "en/guide#add-a-website", guide: "Admin guide", path: ["Knowledge", "Add a website"], content: "Press **Add source**." };
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => {
  for (let i = 0; i < 6; i++) await tick();
};
const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
/**
 * Waits for `check` to give something, at most `ms`: the panel's steps wait for the Markdown renderer's import first,
 * which takes a moment more or less on a busy machine, so a fixed number of turns is not enough.
 */
async function until<T>(check: () => T, what: string, ms = 5000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`not within ${ms} ms: ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  const stub = (url: string, init: RequestInit = {}) =>
    new Promise((resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")));
      const path = String(url).replace(/^\/v1\/admin/, "").split("?")[0]!;
      requests.push({ method: String(init.method ?? "GET"), url: String(url), body: init.body ? JSON.parse(String(init.body)) : undefined });
      const answer = (status: number, json?: unknown) => resolve({ ok: status < 300, status, headers: new Headers(), json: async () => json });
      if (path in auto) return answer(auto[path] === null ? 204 : 200, auto[path]);
      sent.push({ url: String(url), body: init.body ? JSON.parse(String(init.body)) : undefined, answer });
    });
  (globalThis as Record<string, unknown>).fetch = stub;
  (window as unknown as Record<string, unknown>).fetch = stub;
  const media = (query: string) => ({
    get matches() {
      return phone;
    },
    media: query,
    addEventListener: (_: string, fn: () => void) => phoneListeners.push(fn),
    removeEventListener() {},
  });
  (globalThis as Record<string, unknown>).matchMedia = media;
  (window as unknown as Record<string, unknown>).matchMedia = media;
  session = await import("../static/admin/lib/session.js");
  help = await import("../static/admin/lib/help.js");
});

/**
 * The console's shell as admin.js draws it in #app (the menu, the account menu, the phone's bar and the page); as
 * render() does, what is outside #app (the Help panel, dialogs) stays.
 */
function drawShell() {
  if (!$("#app")) document.body.append(Object.assign(document.createElement("div"), { id: "app" }));
  $("#app")!.innerHTML = `<div class="layout"><aside class="side"><nav class="nav"></nav>
    <details class="account"><div class="account-menu"><button class="btn ghost" type="button">Sign out</button></div></details></aside>
    <div><div class="mobilebar"><button class="btn ghost" type="button" aria-label="Menu">M</button></div>
    <main id="main" tabindex="-1"><section class="page"><h1 id="page-title">Widgets</h1></section></main></div></div>`;
}

beforeEach(() => {
  sent = [];
  requests = [];
  phone = false;
  auto = { "/me/whats-new": { version: "1.0.55", current: null, unseen: [] }, "/help/search": { parts: [PART] } };
  document.body.replaceChildren();
  drawShell();
});
afterEach(() => {
  // Each test starts as a new person would.
  session.changeIdentity();
});

/** Opens Help from the menu's button, asks `question` and answers it with `answer`. */
async function askAndAnswer(question: string, answer: unknown) {
  help.mountHelp();
  const open = $(".side .help-open")!;
  open.focus();
  open.click();
  const box = $("#help-q") as HTMLTextAreaElement;
  box.value = question;
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  const ask = await until(() => sent.find((r) => r.url.endsWith("/help/ask")), "the question sent");
  expect(ask.body).toMatchObject({ question, lang: "en", page: "Widgets" });
  ask.answer(200, answer);
  await until(() => $(".help-panel .help-out") && !$(".help-panel .help-waiting") && $(".help-panel .help-question"), "the answer drawn");
}

describe("the Help panel and whoever signs in next", () => {
  it("is removed with the question and the answer once whoever is signed in changes", async () => {
    await askAndAnswer("How do I delete Mario Rossi's conversation?", { answer: "Open **Conversations** [1].", reason: null, sources: [PART], more: [] });
    expect($(".help-panel")!.hidden).toBe(false);
    expect($(".help-panel")!.textContent).toContain("Mario Rossi");
    expect($(".help-panel .help-answer")!.textContent).toContain("Conversations");
    // The question went in the bodies of the search and the question, never in an address (proxies log addresses).
    const search = requests.find((r) => r.url.startsWith("/v1/admin/help/search"))!;
    expect(search).toMatchObject({ method: "POST", url: "/v1/admin/help/search", body: { q: "How do I delete Mario Rossi's conversation?", lang: "en", page: "Widgets" } });
    for (const r of requests) for (const piece of ["Mario", "Rossi", encodeURIComponent("Mario Rossi")]) expect(r.url).not.toContain(piece);

    // Sign out, Switch organization or another person's session: changeIdentity() (lib/auth.js, lib/ui.js).
    session.changeIdentity();
    expect($(".help-panel")).toBeNull();
    expect(document.body.textContent).not.toContain("Mario Rossi");

    // The next person opens Help: an empty panel.
    drawShell();
    help.mountHelp();
    $(".side .help-open")!.click();
    const panel = $(".help-panel")!;
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).not.toContain("Mario Rossi");
    expect(panel.querySelector(".help-answer")).toBeNull();
    expect(($("#help-q") as HTMLTextAreaElement).value).toBe("");
  });

  it("drops an answer still on its way when the person signs out", async () => {
    help.mountHelp();
    $(".side .help-open")!.click();
    const box = $("#help-q") as HTMLTextAreaElement;
    box.value = "Where are the settings?";
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await until(() => sent.some((r) => r.url.endsWith("/help/ask")), "the question sent");
    session.changeIdentity();
    await settle();
    drawShell();
    help.mountHelp();
    $(".side .help-open")!.click();
    await settle();
    expect($(".help-panel")!.textContent).not.toContain("Where are the settings?");
    expect($(".help-panel .help-waiting")).toBeNull();
  });
});

describe("the Help panel's search", () => {
  it("searches with the whole question, a character outside the basic plane included (never cut in half)", async () => {
    const question = `${"a".repeat(499)}😀 ${"b".repeat(300)}`;
    await askAndAnswer(question, { answer: null, reason: "no_match", sources: [], more: [] });
    const search = requests.find((r) => r.url === "/v1/admin/help/search")!;
    expect((search.body as { q: string }).q).toBe(question);
    // Well formed: no half of a surrogate pair left alone.
    expect((search.body as { q: string }).q.isWellFormed()).toBe(true);
  });
});

describe("the Help panel for the keyboard and screen readers", () => {
  it("says on both buttons whether it is open, takes the focus and gives it back", async () => {
    help.mountHelp();
    const buttons = [$(".side .help-open")!, $(".mobilebar .help-open")!];
    for (const b of buttons) expect(b.getAttribute("aria-expanded")).toBe("false");
    buttons[0]!.focus();
    buttons[0]!.click();
    for (const b of buttons) {
      expect(b.getAttribute("aria-expanded")).toBe("true");
      expect(b.getAttribute("aria-controls")).toBe("help-panel");
    }
    expect(document.activeElement).toBe($("#help-q"));
    $(".help-panel")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect($(".help-panel")!.hidden).toBe(true);
    for (const b of buttons) expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(buttons[0]);
  });

  it("on a phone, where it covers the page, leaves the page inert until it closes", async () => {
    phone = true;
    help.mountHelp();
    const open = $(".mobilebar .help-open")!;
    open.focus();
    open.click();
    expect($("#app")!.hasAttribute("inert")).toBe(true);
    // The panel itself is outside the page and usable.
    expect($("#app")!.contains($(".help-panel"))).toBe(false);
    expect(document.activeElement).toBe($("#help-q"));
    ($(".help-top .btn") as HTMLButtonElement).click();
    expect($("#app")!.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(open);
    // Turned to a wider screen while open: the page is usable again.
    open.click();
    expect($("#app")!.hasAttribute("inert")).toBe(true);
    phone = false;
    for (const fn of phoneListeners) fn();
    expect($("#app")!.hasAttribute("inert")).toBe(false);
    // Signed out with it open on a phone: nothing stays inert.
    phone = true;
    for (const fn of phoneListeners) fn();
    expect($("#app")!.hasAttribute("inert")).toBe(true);
    session.changeIdentity();
    expect($("#app")!.hasAttribute("inert")).toBe(false);
  });

  it("on a wide screen leaves the page usable beside it", () => {
    help.mountHelp();
    $(".side .help-open")!.click();
    expect($(".help-panel")!.hidden).toBe(false);
    expect($("#app")!.hasAttribute("inert")).toBe(false);
  });

  it("says why there is no written answer: not in the guide, or the organization's answers for today used up", async () => {
    await askAndAnswer("Write an essay about the console", { answer: null, reason: "not_in_guide", sources: [], more: [PART] });
    expect($(".help-panel .help-why")!.textContent).toBe("Not found in the guide. These are the parts closest to your question.");
    expect($(".help-panel .help-answer")).toBeNull();
    expect($(".help-panel .help-part strong")!.textContent).toBe("Add a website");
    session.changeIdentity();
    drawShell();
    sent = [];
    await askAndAnswer("How do I add a website?", { answer: null, reason: "limit", sources: [], more: [PART] });
    expect($(".help-panel .help-why")!.textContent).toBe("Your organization's written answers for today are used up: these are the parts of the guide that fit.");
  });
});

describe("the notice of what changed", () => {
  const notes = { version: "1.0.55", sections: [{ heading: "Novità", items: ["**Aiuto.** Una riga."] }] };
  const showNotice = async () => {
    auto = { ...auto, "/me/whats-new": { version: "1.0.55", current: notes, unseen: [notes] }, "/me/whats-new/seen": null };
    help.mountHelp();
    return await until(() => $(".whats-new"), "the notice shown");
  };

  it("closed, leaves the focus on the page rather than at the start of the document", async () => {
    const bar = await showNotice();
    const close = bar.querySelector("[aria-label='Close the notice']") as HTMLButtonElement;
    close.focus();
    close.click();
    await settle();
    expect($(".whats-new")).toBeNull();
    expect(document.activeElement).toBe($("#main"));
  });

  it("read, stays until the notes close, then leaves the focus on the page", async () => {
    const bar = await showNotice();
    const read = [...bar.querySelectorAll("button")].find((b) => b.textContent === "What's new")!;
    read.focus();
    read.click();
    const dlg = (await until(() => $("dialog.notes-dialog"), "the notes open")) as HTMLDialogElement;
    // Its button is still there while the notes are open, for the dialog to give the focus back to.
    expect($(".whats-new")).not.toBeNull();
    dlg.close();
    await until(() => !$(".whats-new"), "the notice gone");
    expect(document.activeElement).toBe($("#main"));
  });
});
