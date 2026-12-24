// @vitest-environment happy-dom
/**
 * The console's Help panel (a conversation since 1.0.59) and notice of what changed (static/admin/lib/help.js), on
 * happy-dom, in English: whoever signs in next (after signing out, switching organization or another person's session) gets an empty panel,
 * never the last person's question and answer; the Help buttons say whether it is open; the focus moves into it and
 * back; the conversation stays with the panel and from page to page; a window opened from the page shows the steps being followed; on a
 * phone the page under it is inert; closing or reading the notice leaves the focus on the page.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

type Pending = { url: string; body: unknown; answer: (status: number, json?: unknown) => void };

let help: any;
let session: any;
let ui: any;
let sent: Pending[] = [];
/** Every request the page sent, answered at once or not: its method, address and body. */
let requests: { method: string; url: string; body: unknown }[] = [];
/** Requests answered at once, by path; the others wait for the test. */
let auto: Record<string, unknown> = {};
let phone = false;
/** The window is wide enough for the panel beside the page, not for the menu's words too. */
let tight = false;
/** The window is wide enough for both. */
let wide = false;

const PART = { id: "en/guide#add-a-website", guide: "Admin guide", path: ["Knowledge", "Add a website"], content: "Press **Add source**.\n\nThe rest of the part.", excerpt: "Press **Add source**.", lead: "Press **Add source**." };
/** A «How to» entry: all of it is shown first. */
const STEPS = { id: "en/how-to#add-a-colleague", guide: "How to", path: ["People and access", "Add a colleague"], content: "They get an invitation.\n\n1. Press **Invite**.\n2. Pick the role.", excerpt: "They get an invitation.\n\n1. Press **Invite**.\n2. Pick the role.", lead: "They get an invitation.\n\n1. Press **Invite**.\n2. Pick the role." };
/** An answer as the server gives it, without a model's text unless said. */
const reply = (more: Record<string, unknown>) => ({ answer: null, reason: null, found: "answer", sources: [], more: [], pages: [], other: null, starters: [], ...more });
/** What this person's role can do, by the guide's headings. */
const TOPICS = [{ name: "Answering people", topics: ["Reply to a request", "Finish a request"] }, { name: "People and access", topics: ["Add a colleague"] }];
/** The console's pages, as admin.js gives them. */
const VIEWS = { widgets: { title: "Widgets" }, knowledge: { title: "Knowledge" }, team: { title: "Team" } };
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
      // A phone's screen is not beside anything.
      if (/901px/.test(query)) return wide || tight;
      return phone || (tight && /103rem/.test(query));
    },
    media: query,
    addEventListener() {},
    removeEventListener() {},
  });
  (globalThis as Record<string, unknown>).matchMedia = media;
  (window as unknown as Record<string, unknown>).matchMedia = media;
  session = await import("../static/admin/lib/session.js");
  help = await import("../static/admin/lib/help.js");
  ui = await import("../static/admin/lib/ui.js");
});

/**
 * The console's shell as admin.js draws it in #app: the menu, the account menu, the phone's bar and the page.
 */
function drawShell() {
  if (!$("#app")) document.body.append(Object.assign(document.createElement("div"), { id: "app" }));
  $("#app")!.innerHTML = `<div class="layout"><div class="side-col"><aside class="side"><nav class="nav"></nav>
    <details class="account"><div class="account-menu"><button class="btn ghost" type="button">Sign out</button></div></details></aside></div>
    <div><div class="mobilebar"><button class="btn ghost" type="button" aria-label="Menu">M</button></div>
    <main id="main" tabindex="-1"><section class="page"><h1 id="page-title">Widgets</h1></section></main></div></div>`;
}

beforeEach(() => {
  sent = [];
  requests = [];
  phone = false;
  tight = false;
  wide = false;
  auto = { "/me/whats-new": { version: "1.0.55", current: null, unseen: [] }, "/help/search": { parts: [PART] }, "/help/starters": { questions: ["How do I add a website?", "What is this page for?"], topics: TOPICS } };
  location.hash = "#/widgets";
  document.body.replaceChildren();
  drawShell();
});
afterEach(() => {
  // Each test starts as a new person would.
  session.changeIdentity();
});

/** Opens Help from the menu's button, asks `question` and answers it with `answer`. */
async function askAndAnswer(question: string, answer: unknown) {
  if (!$(".help-panel") || $(".help-panel")!.hidden) {
    help.mountHelp(VIEWS);
    const open = $(".side .help-open")!;
    open.focus();
    open.click();
    // The questions to start from and the topics are there before anyone has written theirs.
    await settle();
  }
  sent = [];
  const box = $("#help-q") as HTMLTextAreaElement;
  box.value = question;
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  const ask = await until(() => sent.find((r) => r.url.endsWith("/help/ask")), "the question sent");
  expect(ask.body).toMatchObject({ question, lang: "en", page: "Widgets", pageId: "widgets" });
  ask.answer(200, answer);
  await until(() => !$(".help-panel .help-waiting") && $(".help-panel .help-turn"), "the answer drawn");
  return ask.body as { history: unknown[] };
}

describe("where the question is asked", () => {
  it("says whether the lists of the console show a row by its name alone, as they do on a phone", async () => {
    expect(await askAndAnswer("How do I change the colors?", reply({ more: [STEPS] }))).toMatchObject({ folded: false });
    phone = true;
    expect(await askAndAnswer("How do I change the colors?", reply({ more: [STEPS] }))).toMatchObject({ folded: true });
  });
});

describe("the Help panel and whoever signs in next", () => {
  it("is removed with the question and the answer once whoever is signed in changes", async () => {
    await askAndAnswer("How do I delete Mario Rossi's conversation?", reply({ answer: "Open **Conversations**.", sources: [PART] }));
    expect($(".help-panel")!.hidden).toBe(false);
    expect($(".help-panel")!.textContent).toContain("Mario Rossi");
    expect($(".help-panel .help-answer")!.textContent).toContain("Conversations");
    // The question went in the body, never in an address (proxies log addresses).
    for (const r of requests) for (const piece of ["Mario", "Rossi", encodeURIComponent("Mario Rossi")]) expect(r.url).not.toContain(piece);

    // Sign out, Switch organization or another person's session: changeIdentity() (lib/auth.js, lib/ui.js).
    session.changeIdentity();
    expect($(".help-panel")).toBeNull();
    expect(document.body.textContent).not.toContain("Mario Rossi");

    // The next person opens Help: an empty panel.
    drawShell();
    help.mountHelp(VIEWS);
    $(".side .help-open")!.click();
    const panel = $(".help-panel")!;
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).not.toContain("Mario Rossi");
    expect(panel.querySelector(".help-answer")).toBeNull();
    expect(($("#help-q") as HTMLTextAreaElement).value).toBe("");
  });

  it("drops an answer still on its way when the person signs out", async () => {
    help.mountHelp(VIEWS);
    $(".side .help-open")!.click();
    const box = $("#help-q") as HTMLTextAreaElement;
    box.value = "Where are the settings?";
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await until(() => sent.some((r) => r.url.endsWith("/help/ask")), "the question sent");
    session.changeIdentity();
    await settle();
    drawShell();
    help.mountHelp(VIEWS);
    $(".side .help-open")!.click();
    await settle();
    expect($(".help-panel")!.textContent).not.toContain("Where are the settings?");
    expect($(".help-panel .help-waiting")).toBeNull();
  });
});

describe("the Help panel's search", () => {
  it("shows the guide's lines while a written answer takes long, searched with the whole question (never cut in half)", async () => {
    const question = `${"a".repeat(499)}😀 ${"b".repeat(300)}`;
    help.mountHelp(VIEWS);
    $(".side .help-open")!.click();
    const box = $("#help-q") as HTMLTextAreaElement;
    box.value = question;
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await until(() => $(".help-early"), "the guide's lines", 9000);
    expect($(".help-early .help-place span")!.textContent).toBe("Add a website");
    const search = requests.find((r) => r.url === "/v1/admin/help/search")!;
    expect(search).toMatchObject({ method: "POST", body: { lang: "en", page: "Widgets", pageId: "widgets" } });
    expect((search.body as { q: string }).q).toBe(question);
    // Well formed: no half of a surrogate pair left alone.
    expect((search.body as { q: string }).q.isWellFormed()).toBe(true);
    // Opened to be read meanwhile, it is not taken away when the answer comes.
    ($(".help-early details") as HTMLDetailsElement).open = true;
    sent.find((r) => r.url.endsWith("/help/ask"))!.answer(200, reply({ answer: "Press it.", sources: [PART] }));
    await until(() => !$(".help-waiting"), "the answer drawn");
    expect($(".help-answer")!.textContent).toContain("Press it.");
    expect($(".help-answer details[open]")).not.toBeNull();
  }, 15_000);
});

describe("the conversation in the Help panel", () => {
  const written = (answer: string, pages: unknown[] = []) => reply({ answer, sources: [PART], pages });

  it("starts from questions for the page open, one click each, and follows the page", async () => {
    help.mountHelp(VIEWS);
    $(".side .help-open")!.click();
    const offered = await until(() => $(".help-starter"), "the questions offered");
    expect(requests.find((r) => r.url.includes("/help/starters"))!.url).toBe("/v1/admin/help/starters?lang=en&page=widgets");
    auto["/help/starters"] = { questions: ["How do I answer a request?"] };
    location.hash = "#/inbox";
    window.dispatchEvent(new Event("hashchange"));
    await until(() => $(".help-starter")?.textContent === "How do I answer a request?", "the other page's questions");
    expect(offered.isConnected).toBe(false);
    $(".help-starter")!.click();
    const ask = await until(() => sent.find((r) => r.url.endsWith("/help/ask")), "the question sent");
    expect(ask.body).toMatchObject({ question: "How do I answer a request?", history: [], pageId: "inbox" });
    expect($(".help-start")!.hidden).toBe(true);
    // Of no list: no way back to one.
    expect($(".help-back")).toBeNull();
  });

  it("goes on with the turns before, kept while the panel is closed and from page to page, until «New question»", async () => {
    expect((await askAndAnswer("How do I add a website?", written("Press **Add source**."))).history).toEqual([]);
    $(".help-close")!.click();
    expect($(".help-panel")!.hidden).toBe(true);
    $(".side .help-open")!.click();
    drawShell();
    help.mountHelp(VIEWS);
    expect($(".help-panel")!.hidden).toBe(false);
    expect((await askAndAnswer("And a file?", written("Press **Upload**."))).history).toEqual([{ question: "How do I add a website?", answer: "Press **Add source**." }]);
    expect([...document.querySelectorAll(".help-question")].map((q) => q.textContent)).toEqual(["How do I add a website?", "And a file?"]);
    for (const n of [3, 4]) await askAndAnswer(`Question ${n}`, written(`Answer ${n}.`));
    // The last three only.
    expect((await askAndAnswer("Question 5", written("Answer 5."))).history).toHaveLength(3);
    $(".help-new")!.click();
    expect(document.querySelectorAll(".help-turn")).toHaveLength(0);
    expect($(".help-start")!.hidden).toBe(false);
    expect(document.activeElement).toBe($("#help-q"));
    expect((await askAndAnswer("Question 6", written("Answer 6."))).history).toEqual([]);
    // Nothing of it is kept in the browser.
    for (const store of [localStorage, sessionStorage]) for (let i = 0; i < store.length; i++) expect(store.getItem(store.key(i)!)).not.toMatch(/website|Question \d/);
  });

  it("puts the answer first, its source in one closed line, and links only to the console's pages this person opens", async () => {
    await askAndAnswer("How do I add a website?", written("Press **Add source**.", [{ page: "knowledge", open: true, roles: [] }, { page: "team", open: false, roles: ["owner"] }, { page: "https://evil.example", open: true, roles: [] }]));
    const kids = [...$(".help-answer")!.children].map((el) => el.className);
    expect(kids).toEqual(["help-text", "help-pages", "small help-from"]);
    expect([...document.querySelectorAll(".help-pages a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Open Knowledge", "#/knowledge"]]);
    const from = $(".help-from") as HTMLDetailsElement;
    expect(from.open).toBe(false);
    expect(from.querySelector("summary")!.textContent).toBe("From the guide: Add a website");
    // The lines that fit, then the whole part on request.
    expect(from.textContent).not.toContain("The rest of the part");
    (from.querySelector(".help-whole") as HTMLButtonElement).click();
    expect(from.textContent).toContain("The rest of the part");
  });

  it("says who does what this person's role cannot, on the page open and elsewhere", async () => {
    await askAndAnswer("How do I change the colors?", written("Change them in **Widgets**.", [{ page: "widgets", open: true, roles: ["owner", "admin"] }]));
    expect($(".help-pages a")).toBeNull();
    expect($(".help-pages p")!.textContent).toBe("Changes there are made by: Owner, Admin.");
    const last = () => document.querySelector(".help-turn:last-child .help-answer")!;
    const other = (pages: unknown[], how = true) => reply({ reason: "other_role", found: "nothing", other: { name: "Add a colleague", roles: ["owner", "admin"], how }, pages });
    const says = () => [...last().querySelectorAll("h4, p, a")].map((el) => el.textContent);
    const at = (page: string) => [{ page, open: true, roles: ["owner", "admin"] }];
    // How to do it was asked: who does it comes first, then where they can see it, with the way there.
    const WHO = "Your role cannot do this. Ask someone with the role Owner or Admin.";
    await askAndAnswer("How do I invite a colleague?", other(at("team")));
    expect(says()).toEqual(["Add a colleague", WHO, "You can see how it is now in Team.", "Open Team"]);
    expect(last().querySelector("a")!.getAttribute("href")).toBe("#/team");
    // How it is now was asked: the other way round.
    const CHANGE = "To change something, ask someone with the role Owner or Admin.";
    await askAndAnswer("Who is in the team?", other(at("team"), false));
    expect(says()).toEqual(["You can see how it is now in Team.", "Open Team", CHANGE]);
    await askAndAnswer("Who is in the team?", other(at("widgets"), false));
    expect(says()).toEqual(["You can see how it is now on this page.", CHANGE]);
    // Of a page they do not open, only who does it: no way to a page that refuses them.
    for (const pages of [[], [{ page: "team", open: false, roles: ["owner", "admin"] }]]) {
      await askAndAnswer("How do I invite a colleague?", other(pages));
      expect(says()).toEqual(["Add a colleague", WHO]);
      expect(last().querySelector("a, button")).toBeNull();
    }
  });
});

describe("the Help panel for the keyboard and screen readers", () => {
  it("says on both buttons whether it is open, takes the focus and gives it back", async () => {
    help.mountHelp(VIEWS);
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

  it("on a phone, where it covers the page, leaves the rest inert until it closes", async () => {
    phone = true;
    help.mountHelp(VIEWS);
    const open = $(".mobilebar .help-open")!;
    const rest = () => [...$(".layout")!.children].filter((el) => el !== $(".help-panel"));
    const inert = () => rest().map((el) => el.hasAttribute("inert"));
    open.focus();
    open.click();
    expect(inert()).toEqual([true, true]);
    expect($(".help-panel")!.hasAttribute("inert")).toBe(false);
    $(".help-close")!.click();
    expect(inert()).toEqual([false, false]);
    expect(document.activeElement).toBe(open);
    // Turned to a wider screen while open: the page is usable again.
    open.click();
    phone = false;
    window.dispatchEvent(new Event("resize"));
    expect(inert()).toEqual([false, false]);
    // The console drawn again under it (another language): the new page is covered too.
    phone = true;
    window.dispatchEvent(new Event("resize"));
    drawShell();
    help.mountHelp(VIEWS);
    expect(inert()).toEqual([true, true]);
    // Signed out with it open on a phone: nothing stays inert.
    session.changeIdentity();
    expect(inert()).toEqual([false, false]);
  });

  it("beside the page in a narrow window folds the menu once while it is open", () => {
    const folded: boolean[] = [];
    help.mountHelp(VIEWS, "widgets", (on: boolean) => folded.push(on));
    const open = $(".side .help-open")!;
    open.click();
    expect(folded).toEqual([]);
    tight = true;
    window.dispatchEvent(new Event("resize"));
    expect(folded).toEqual([true]);
    // Opened again by hand meanwhile, it is not folded at every size of the window.
    window.dispatchEvent(new Event("resize"));
    expect(folded).toEqual([true]);
    $(".help-close")!.click();
    expect(folded).toEqual([true, false]);
    // Signed out with it open: the next person's menu is as they left it.
    open.click();
    expect(folded.at(-1)).toBe(true);
    session.changeIdentity();
    expect(folded.at(-1)).toBe(false);
  });

  it("on a wide screen is beside the page, which stays usable", () => {
    help.mountHelp(VIEWS);
    $(".side .help-open")!.click();
    expect($(".layout > .side-col + .help-panel")!.hidden).toBe(false);
    expect($("[inert]")).toBeNull();
  });

  const last = () => document.querySelector(".help-turn:last-child .help-answer") as HTMLElement;

  it("without a model, gives the steps of a «How to», or a part's first lines with the rest one click away", async () => {
    await askAndAnswer("How do I add a colleague?", reply({ reason: "no_model", more: [STEPS, PART], pages: [{ page: "team", open: true, roles: [] }] }));
    expect([...last().children].map((el) => el.className)).toEqual(["help-first", "help-pages", "small help-from"]);
    expect(last().querySelector("h4")!.textContent).toBe("Add a colleague");
    // No Markdown renderer here: the steps as a list are in e2e/console-help.spec.js.
    expect(last().querySelector(".help-first .help-text")!.textContent).toMatch(/^They get an invitation\.\s+1\. Press \*\*Invite\*\*\.\s+2\. Pick the role\.$/);
    // The entry is there whole: under it only what the guide says elsewhere, closed.
    const more = last().querySelector(".help-from") as HTMLDetailsElement;
    expect(more.open).toBe(false);
    expect(more.querySelector("summary")!.textContent).toBe("Read in the guide");
    expect([...more.querySelectorAll(".help-place span")].map((el) => el.textContent)).toEqual(["Add a website"]);

    await askAndAnswer("How do I add a website?", reply({ reason: "limit", more: [PART] }));
    expect(last().querySelector(".help-why")!.textContent).toBe("Today's written answers are used up.");
    expect(last().querySelector(".help-first")!.textContent).toBe("Add a websitePress **Add source**.");
    expect([...last().querySelectorAll(".help-from .help-place span")].map((el) => el.textContent)).toEqual(["Add a website"]);
    // A part with no line that says it alone is open below its name.
    await askAndAnswer("Why does the chat not show?", reply({ reason: "no_model", more: [{ ...PART, lead: "" }] }));
    expect((last().querySelector(".help-from") as HTMLDetailsElement).open).toBe(true);
  });

  it("not sure, offers a few parts, closed; with nothing in the guide says so and gives the questions to start from", async () => {
    await askAndAnswer("How do I change the color?", reply({ reason: "no_model", found: "near", more: [STEPS, PART] }));
    expect(last().querySelector(".help-why")!.textContent).toBe("The guide has no clear answer to this. You may be looking for:");
    expect([...last().querySelectorAll(".help-part")].map((d) => (d as HTMLDetailsElement).open)).toEqual([false, false]);
    expect((last().querySelector(".help-topics") as HTMLDetailsElement).open).toBe(false);
    expect(last().querySelector(".help-first")).toBeNull();

    await askAndAnswer("When is the waste tax due?", reply({ reason: "no_match", found: "nothing", starters: ["How do I add a website?", "What is this page for?"] }));
    expect(last().querySelector(".help-why")!.textContent).toBe("Not found in the guide. You can start from here, or look through all topics:");
    expect(last().querySelector(".help-part")).toBeNull();
    expect([...last().querySelectorAll(".help-topics h4")].map((h) => h.textContent)).toEqual(["Answering people", "People and access"]);
    const starters = [...last().querySelectorAll<HTMLButtonElement>(".help-starter")];
    expect(starters.map((b) => b.textContent)).toEqual(["How do I add a website?", "What is this page for?"]);
    sent = [];
    starters[0]!.click();
    const ask = await until(() => sent.find((r) => r.url.endsWith("/help/ask")), "the question sent");
    expect(ask.body).toMatchObject({ question: "How do I add a website?" });
    // A question of the help's own needs no other name over its answer.
    ask.answer(200, reply({ more: [PART] }));
    await until(() => !$(".help-panel .help-waiting"), "the answer drawn");
    expect(last().querySelector("h4")).toBeNull();
    expect(last().querySelector(".help-first")!.textContent).toBe("Press **Add source**.");
  });

  it("of a question that is not about the console says so, not that the guide lacks it", async () => {
    await askAndAnswer("When is the waste tax due?", reply({ reason: "not_about", found: "nothing", starters: ["How do I add a website?"] }));
    expect(last().querySelector(".help-why")!.textContent).toBe("Here you find only how to use the console: there is nothing about this. You can start from here, or look through all topics:");
    expect(last().querySelectorAll(".help-starter")).toHaveLength(1);
    expect((last().querySelector(".help-topics") as HTMLDetailsElement).open).toBe(false);
  });

  it("tells a screen reader the answer's name, or what was not found, in a sentence", async () => {
    const heard = () => $("body > [role=status][aria-live]")?.textContent;
    const says = async (answer: unknown, text: string) => {
      await askAndAnswer("How do I add a colleague?", answer);
      await until(() => heard() === text, `${text} (${heard()})`);
    };
    await says(reply({ more: [STEPS] }), "Add a colleague: answer ready");
    await says(reply({ answer: "Press **Invite**.", sources: [STEPS] }), "Answer ready");
    await says(reply({ answer: "For another question, write below." }), "For another question, write below.");
    await says(reply({ found: "near", more: [STEPS, PART] }), "The guide has no clear answer to this. You may be looking for:");
    await says(reply({ reason: "not_about", found: "nothing" }), "Here you find only how to use the console: there is nothing about this. You can start from here, or look through all topics:");
    await says(reply({ reason: "no_question", found: "nothing" }), "What would you like to do? Write it below, or start here:");
    const other = { name: "Add a colleague", roles: ["admin"], how: true };
    await says(reply({ reason: "other_role", found: "nothing", other }), "Your role cannot do this. Ask someone with the role Admin.");
    const pages = [{ page: "team", open: true, roles: ["admin"] }];
    await says(reply({ reason: "other_role", found: "nothing", other, pages }), "Your role cannot do this. Ask someone with the role Admin. You can see how it is now in Team.");
    await says(reply({ reason: "other_role", found: "nothing", other: { ...other, how: false }, pages }), "You can see how it is now in Team. To change something, ask someone with the role Admin.");
  });

  it("calls a page and its button what the menu calls them now, in the panel and in a window", async () => {
    wide = true;
    const content = "Hours are kept.\n\n1. Open **Operator hours**.\n2. In **Offices** (or **Groups**), press **New office**.";
    const names = () => [[/(?<=\*\*)Operator hours(?=\*\*)/g, "General hours"], [/\*\*Offices\*\* \([^*()]+ \*\*Groups\*\*\)/g, "**Groups**"], [/(?<=\*\*)New office(?=\*\*)/g, "New group"]];
    help.mountHelp(VIEWS, "widgets", () => {}, names);
    $(".side .help-open")!.click();
    // askAndAnswer() finds the panel open and leaves the names as they are.
    await askAndAnswer("When are we open?", reply({ more: [{ ...STEPS, content, excerpt: content, lead: content }], pages: [{ page: "widgets", open: true, roles: [] }] }));
    const now = /1\. Open \*\*General hours\*\*\.\s+2\. In \*\*Groups\*\*, press \*\*New group\*\*\./;
    expect(last().querySelector(".help-first")!.textContent).toMatch(now);
    const dlg = ui.modal("Hours", document.createElement("form")) as HTMLDialogElement;
    expect(dlg.querySelector(".help-steps .help-text")!.textContent).toMatch(now);
    dlg.close();
  });
});

describe("a window opened from the page while its steps are followed", () => {
  const HERE = [{ page: "widgets", open: true, roles: [] }];
  const guided = (pages: unknown[] = HERE) => reply({ reason: "no_model", more: [STEPS], pages });
  const steps = (dlg: HTMLElement) => dlg.querySelector(".help-steps") as HTMLDetailsElement | null;
  /** What a window opened now shows of them; the window closes again. */
  const inWindow = (content: HTMLElement = document.createElement("form"), options?: unknown) => {
    const dlg = ui.modal("Invite", content, options) as HTMLDialogElement;
    const box = steps(dlg);
    const seen = box && { open: box.open, name: box.querySelector("summary")!.textContent, text: box.querySelector(".help-text")!.textContent!.includes("1. Press **Invite**.") };
    dlg.close();
    return seen;
  };
  const beside = () => (wide = true);
  const OPEN = { open: true, name: "Help: Add a colleague", text: true };

  it("shows them under its title beside the page, before the form, and as the person left them", async () => {
    beside();
    await askAndAnswer("How do I add a colleague?", guided());
    const dlg = ui.modal("Invite", document.createElement("form")) as HTMLDialogElement;
    expect([...dlg.children].map((el) => el.className)).toEqual(["top", "small help-steps", "dlg-body"]);
    dlg.close();
    expect(inWindow()).toEqual(OPEN);
    // Closed there, they stay closed in the next window, until another answer.
    const next = ui.modal("Invite", document.createElement("form")) as HTMLDialogElement;
    steps(next)!.querySelector("summary")!.click();
    next.close();
    expect(inWindow()).toEqual({ ...OPEN, open: false });
    await askAndAnswer("How do I add a colleague?", guided());
    expect(inWindow()).toEqual(OPEN);
    // The answer a model wrote has the question for its name.
    await askAndAnswer("And how do I invite two?", reply({ answer: "Twice:\n\n1. Press **Invite**.", sources: [PART], pages: HERE }));
    expect(inWindow()).toEqual({ ...OPEN, name: "Help: And how do I invite two?" });
  });

  it("shows nothing where they are not about the page, not steps, or asked away", async () => {
    beside();
    await askAndAnswer("How do I add a colleague?", guided([{ page: "team", open: true, roles: [] }]));
    expect(inWindow()).toBeNull();
    await askAndAnswer("How do I add a website?", reply({ more: [PART], pages: HERE }));
    expect(inWindow()).toBeNull();
    await askAndAnswer("How do I add a colleague?", reply({ found: "near", more: [STEPS], pages: HERE }));
    expect(inWindow()).toBeNull();
    await askAndAnswer("How do I add a colleague?", guided());
    // Not in a question, nor in a window of the console's own.
    expect(inWindow(Object.assign(document.createElement("div"), { className: "confirm" }))).toBeNull();
    expect(inWindow(undefined, { steps: false })).toBeNull();
    // The panel closed beside the page: no longer followed.
    $(".help-close")!.click();
    expect(inWindow()).toBeNull();
    $(".side .help-open")!.click();
    expect(inWindow()).toEqual(OPEN);
    $(".help-new")!.click();
    expect(inWindow()).toBeNull();
    // Nor do they stay for whoever signs in next.
    await askAndAnswer("How do I add a colleague?", guided());
    session.changeIdentity();
    drawShell();
    help.mountHelp(VIEWS);
    $(".side .help-open")!.click();
    expect(inWindow()).toBeNull();
  });

  it("on a phone, where the panel was closed to go on, offers them in one line for a while", async () => {
    phone = true;
    await askAndAnswer("How do I add a colleague?", guided());
    $(".help-close")!.click();
    expect(inWindow()).toEqual({ ...OPEN, open: false });
    const now = Date.now;
    try {
      Date.now = () => now() + 16 * 60_000;
      expect(inWindow()).toBeNull();
    } finally {
      Date.now = now;
    }
  });
});

describe("all the topics", () => {
  it("are one click away before anything is asked, by their headings, and one chosen is asked by its name", async () => {
    help.mountHelp(VIEWS);
    $(".side .help-open")!.click();
    const list = await until(() => $(".help-start .help-topics") as HTMLDetailsElement | null, "the topics");
    expect(list.open).toBe(false);
    expect(list.querySelector("summary")!.textContent).toBe("All topics");
    expect([...list.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Answering people", "People and access"]);
    const topics = [...list.querySelectorAll<HTMLButtonElement>("li .help-topic")];
    expect(topics.map((b) => b.textContent)).toEqual(["Reply to a request", "Finish a request", "Add a colleague"]);
    // Another page open beside it: the list stays as it is, open where it was.
    list.open = true;
    location.hash = "#/knowledge";
    window.dispatchEvent(new Event("hashchange"));
    await settle();
    expect($(".help-start .help-topics")).toBe(list);
    expect(document.querySelectorAll(".help-topics")).toHaveLength(1);

    sent = [];
    topics[2]!.focus();
    topics[2]!.click();
    const ask = await until(() => sent.find((r) => r.url.endsWith("/help/ask")), "the question sent");
    expect(ask.body).toMatchObject({ question: "Add a colleague" });
    // The button went away with the start: the focus is on the question, not lost.
    expect(document.activeElement).toBe($(".help-question"));
    ask.answer(200, reply({ more: [STEPS] }));
    await until(() => !$(".help-panel .help-waiting"), "the answer drawn");
    // Its name is said once, as the question.
    expect($(".help-first h4")).toBeNull();
    expect($(".help-first")!.textContent).toContain("They get an invitation.");

    // Back to the list, open as it was, on the topic chosen: the conversation begins again.
    const back = $(".help-turn > .help-back")!;
    expect(back.textContent).toBe("Back to the topics");
    back.click();
    expect(document.querySelectorAll(".help-turn")).toHaveLength(0);
    expect($(".help-start")!.hidden).toBe(false);
    expect(list.open).toBe(true);
    expect(document.activeElement).toBe(topics[2]);
  });

  it("chosen in an answer's own list, are gone back to there, with the conversation as it is", async () => {
    await askAndAnswer("When is the waste tax due?", reply({ reason: "no_match", found: "nothing" }));
    expect($(".help-back")).toBeNull();
    const topic = document.querySelector<HTMLButtonElement>(".help-turn .help-topic")!;
    sent = [];
    topic.click();
    (await until(() => sent.find((r) => r.url.endsWith("/help/ask")), "the question sent")).answer(200, reply({ more: [STEPS] }));
    await until(() => !$(".help-panel .help-waiting"), "the answer drawn");
    $(".help-turn:last-child > .help-back")!.click();
    expect(document.querySelectorAll(".help-turn")).toHaveLength(2);
    expect(document.activeElement).toBe(topic);
  });

  it("are not offered when there are none", async () => {
    auto = { ...auto, "/help/starters": { questions: [], topics: [] } };
    help.mountHelp(VIEWS);
    $(".side .help-open")!.click();
    await settle();
    expect($(".help-topics")).toBeNull();
    await askAndAnswer("When is the waste tax due?", reply({ reason: "no_match", found: "nothing" }));
    expect($(".help-topics")).toBeNull();
  });

  it("go with the person, also when they come after the sign-out", async () => {
    const { "/help/starters": theirs, ...rest } = auto;
    for (const late of [false, true]) {
      auto = late ? rest : { ...rest, "/help/starters": theirs };
      drawShell();
      help.mountHelp(VIEWS);
      $(".side .help-open")!.click();
      const first = late ? await until(() => sent.find((r) => r.url.includes("/help/starters")), "the list asked for") : null;
      if (!late) await until(() => $(".help-topics"), "the topics");
      session.changeIdentity();
      // The next person, whose own list does not come.
      auto = rest;
      drawShell();
      help.mountHelp(VIEWS);
      $(".side .help-open")!.click();
      first?.answer(200, theirs);
      await settle();
      await askAndAnswer("When is the waste tax due?", reply({ reason: "no_match", found: "nothing" }));
      expect($(".help-topics"), late ? "after" : "before").toBeNull();
      session.changeIdentity();
    }
  });
});

describe("the notice of what changed", () => {
  const notes = { version: "1.0.55", sections: [{ heading: "Novità", items: ["**Aiuto.** Una riga."] }] };
  const showNotice = async () => {
    auto = { ...auto, "/me/whats-new": { version: "1.0.55", current: notes, unseen: [notes] }, "/me/whats-new/seen": null };
    location.hash = "#/widgets";
    help.mountHelp(VIEWS, "widgets");
    return await until(() => $(".whats-new"), "the notice shown");
  };
  const goTo = (hash: string) => {
    location.hash = hash;
    window.dispatchEvent(new Event("hashchange"));
  };

  it("is only on the page the console opens on, until it is closed", async () => {
    await showNotice();
    goTo("#/knowledge");
    expect($(".whats-new")).toBeNull();
    // From there the notes are in the account menu.
    expect($(".account-menu .notes-open")).not.toBeNull();
    goTo("#/widgets?q=1");
    ($(".whats-new [aria-label='Close the notice']") as HTMLButtonElement).click();
    goTo("#/knowledge");
    goTo("#/widgets");
    expect($(".whats-new")).toBeNull();
  });

  it("opened on another page, waits for the first one", async () => {
    auto = { ...auto, "/me/whats-new": { version: "1.0.55", current: notes, unseen: [notes] } };
    location.hash = "#/knowledge";
    help.mountHelp(VIEWS, "widgets");
    await until(() => $(".account-menu .notes-open"), "the notes in the account menu");
    expect($(".whats-new")).toBeNull();
    goTo("#/widgets");
    expect($(".whats-new")).not.toBeNull();
    // Signed out before it was read: it is not the next person's.
    session.changeIdentity();
    drawShell();
    goTo("#/widgets");
    expect($(".whats-new")).toBeNull();
  });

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
