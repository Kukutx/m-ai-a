// Nothing in the chat moves by itself or hides what comes next (1.0.59): an offer of a person answered, a request the team
// closes, a person who joins and leaves, an answer still being written. Looked at in every frame, as one picture at the end
// shows none of it. A real browser, server and database.
import { expect, test } from "./helpers.js";
import { handoffWidget, openChat } from "./handoff-widget.js";

const SIZES = [
  ["a phone", { viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true }, 16],
  ["a small phone with text at 125 %", { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true }, 20],
  ["a computer", { viewport: { width: 1280, height: 800 } }, 16],
];

/** The text size the visitor set in the browser: 16 as it comes, 20 for 125 %. */
const textAt = async (page, size) => (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: size, fixed: 13 } });

/** From now on, each different frame: how far the end is below, where the first message starts, the round button, the header's height. */
const watch = (panel) =>
  panel.evaluate((p) => {
    const body = p.querySelector(".ga-body");
    const seen = (window.seen = []);
    const round = (n) => Math.round(n);
    const run = (window.run = {});
    const look = () => {
      if (window.run !== run) return;
      const row = {
        below: round(body.scrollHeight - body.scrollTop - body.clientHeight),
        top: round(body.querySelector(".ga-msg-user").getBoundingClientRect().top - p.getBoundingClientRect().top),
        button: !p.querySelector(".ga-to-latest").hidden,
        header: round(p.querySelector(".ga-header").offsetHeight),
      };
      if (JSON.stringify(row) !== JSON.stringify(seen.at(-1))) seen.push(row);
      requestAnimationFrame(look);
    };
    look();
  });
/** The frames since, once nothing changed for half a second. */
async function frames(page) {
  let n = -1;
  while (n !== (n = await page.evaluate(() => window.seen.length))) await page.waitForTimeout(500);
  return page.evaluate(() => ((window.run = null), window.seen));
}

/** Answers come from the test, piece by piece: `say(type, data)` in the page, while `window.scripted` is set. */
const scriptedAnswers = (page) =>
  page.addInitScript(() => {
    const real = window.fetch;
    let seq = 0;
    window.fetch = (url, init) => {
      const run = /\/v1\/runs\/([^/]+)\/events/.exec(String(url))?.[1];
      if (!run || !window.scripted) return real(url, init);
      const body = new ReadableStream({
        start(c) {
          window.say = (type, data) => c.enqueue(new TextEncoder().encode(`id: ${++seq}\nevent: ${type}\ndata: ${JSON.stringify({ seq, runId: run, ts: new Date().toISOString(), type, data })}\n\n`));
        },
      });
      return Promise.resolve(new Response(body, { headers: { "content-type": "text/event-stream" } }));
    };
  });
const complete = (content, status = "complete") => ({ message: { id: "msg_scripted", conversationId: "c", role: "assistant", content, citations: [], status, feedback: null, createdAt: new Date().toISOString() } });

async function ask(panel, question) {
  await panel.getByRole("textbox").fill(question);
  await panel.getByRole("textbox").press("Enter");
}
/** Two questions with their answers: more than the panel holds. */
async function talk(panel) {
  for (const n of [1, 2]) {
    await ask(panel, `Domanda ${n}: ${"devo rinnovare la carta d'identità di mio figlio minorenne e vorrei sapere come si fa. ".repeat(3)}`);
    await expect(panel.locator(".ga-msg-assistant .ga-meta time")).toHaveCount(n, { timeout: 15_000 });
  }
}

/** What moved up never comes back down: each frame's `top` is the one before or less. */
const falls = (seen) => seen.some((s, i) => i && s.top > seen[i - 1].top);
/** To the end, as a visitor who read all of it, and at rest. */
async function toEnd(page, panel) {
  await panel.locator(".ga-body").evaluate((b) => (b.scrollTop = b.scrollHeight));
  await page.waitForTimeout(700);
}
/** Further up, without the smooth scrolling. */
async function readUp(page, panel) {
  await panel.locator(".ga-body").evaluate((b) => ((b.style.scrollBehavior = "auto"), (b.scrollTop = 60), (b.style.scrollBehavior = "")));
  await page.waitForTimeout(100);
}

let w;
test.afterEach(async () => {
  await w?.remove();
  w = undefined;
});

for (const [where, use, size] of SIZES)
  for (const preset of ["default", "institutional"])
    test.describe(`${where}, ${preset}`, () => {
      test.use(use);

      test("an offer of a person answered: the card goes and the notice comes in one step, the end in view", async ({ page, request }) => {
        await textAt(page, size);
        w = await handoffWidget(request, {}, { theme: { preset } });
        const { panel, person } = await openChat(page, w.widget.id);
        await talk(panel);
        for (const answer of ["No, continuare con l'assistente", "Sì, parlare con un operatore"]) {
          await person.click();
          const button = panel.getByRole("button", { name: answer });
          await expect(button).toBeInViewport({ ratio: 1 });
          await page.waitForTimeout(600);
          await watch(panel);
          await button.click();
          await expect(panel.locator(answer[0] === "S" ? ".ga-wait" : ".ga-system")).toBeVisible();
          const seen = await frames(page);
          // Where it was, and where it is: nothing between, no way back.
          expect(seen.length, JSON.stringify(seen)).toBeLessThanOrEqual(2);
          expect(seen.at(-1).below).toBeLessThan(2);
          expect(seen.some((s) => s.button)).toBe(false);
        }
      });

      test("a person joins, answers and closes, the visitor writes on: one step each, no way back, no button over the words", async ({ page, request }) => {
        await textAt(page, size);
        w = await handoffWidget(request, { confirm: false }, { theme: { preset } });
        const { panel, person } = await openChat(page, w.widget.id);
        await talk(panel);
        await person.click();
        await expect(panel.locator(".ga-wait")).toBeVisible();
        const id = await w.conversation(page);
        await toEnd(page, panel);
        const step = async (act, done, most = 2) => {
          await watch(panel);
          await act();
          await done();
          const seen = await frames(page);
          expect(seen.some((s) => s.button), JSON.stringify(seen)).toBe(false);
          expect(falls(seen), JSON.stringify(seen)).toBe(false);
          expect(new Set(seen.map((s) => s.header)).size, JSON.stringify(seen)).toBe(1);
          if (most) expect(new Set(seen.map((s) => s.top)).size, JSON.stringify(seen)).toBeLessThanOrEqual(most);
          expect(seen.at(-1).below).toBeLessThan(2);
        };
        await step(() => w.admin("POST", `/conversations/${id}/assign`, { displayName: "Alessandra Montefiorino R" }), () => expect(panel.locator(".ga-msg-person")).toBeInViewport({ ratio: 1 }));
        const close = () => step(() => w.admin("POST", `/conversations/${id}/release`, { resolve: true }), () => expect(panel.locator(".ga-end-btn")).toBeInViewport({ ratio: 1 }));
        // In the box, as someone about to write; then out of it, as someone who reads: the note under it is there.
        await panel.getByRole("textbox").focus();
        await toEnd(page, panel);
        await close();
        await w.admin("POST", `/conversations/${id}/reply`, { content: "Un'ultima cosa." });
        await expect(panel.locator(".ga-msg-person")).toHaveCount(2);
        await panel.locator(".ga-body").evaluate((b) => b.focus({ preventScroll: true }));
        await toEnd(page, panel);
        await close();
        // The visitor's own words glide in: only ever up.
        await step(() => ask(panel, "Grazie, un'altra cosa: quando apre la biblioteca?"), () => expect(panel.locator(".ga-msg-assistant .ga-meta time")).toHaveCount(5, { timeout: 15_000 }), 0);
      });

      test("a person joins while the visitor reads further up: nothing moves", async ({ page, request }) => {
        await textAt(page, size);
        w = await handoffWidget(request, { confirm: false }, { theme: { preset } });
        const { panel, person } = await openChat(page, w.widget.id);
        await talk(panel);
        await person.click();
        await expect(panel.locator(".ga-wait")).toBeVisible();
        const id = await w.conversation(page);
        await toEnd(page, panel);
        await readUp(page, panel);
        await watch(panel);
        await w.admin("POST", `/conversations/${id}/assign`, { displayName: "Maria Rossi" });
        await expect(panel.locator(".ga-msg-person")).toBeAttached();
        expect(new Set((await frames(page)).map((s) => s.top)).size).toBe(1);
      });

      test("the team closes the request: «Nuova conversazione» is in view with the notice; who reads further up is not moved", async ({ page, request }) => {
        await textAt(page, size);
        w = await handoffWidget(request, {}, { theme: { preset } });
        const { panel } = await openChat(page, w.widget.id);
        await talk(panel);
        const id = await w.conversation(page);
        const close = () => w.admin("POST", `/conversations/${id}/release`, { resolve: true });
        // An answer longer than the panel is read from its start: to the end, as a visitor who read it.
        await panel.locator(".ga-body").evaluate((b) => (b.scrollTop = b.scrollHeight));
        await page.waitForTimeout(600);
        await w.admin("POST", `/conversations/${id}/reply`, { content: "Buongiorno, la aiuto io." });
        await expect(panel.locator(".ga-msg-person")).toBeInViewport();
        await close();
        const again = panel.locator(".ga-end-btn");
        await expect(again).toBeInViewport({ ratio: 1 });
        // Drawn anew after a reload: there from the first frame.
        await page.reload();
        await openChat(page, w.widget.id, { goto: false });
        await expect(again).toBeInViewport({ ratio: 1 });
        // Further up.
        await w.admin("POST", `/conversations/${id}/reply`, { content: "Un'ultima cosa." });
        await expect(panel.locator(".ga-msg-person").last()).toBeInViewport();
        await expect(again).toHaveCount(0);
        await page.waitForTimeout(600);
        await panel.locator(".ga-body").evaluate((b) => ((b.style.scrollBehavior = "auto"), (b.scrollTop = 60)));
        await page.waitForTimeout(100);
        await watch(panel);
        await close();
        await expect(again).toBeAttached();
        expect(new Set((await frames(page)).map((s) => s.top)).size).toBe(1);
      });
    });

test.describe("a small phone with text at 125 %", () => {
  test.use(SIZES[1][1]);
  test("an offer in the assistant's words answered: one step", async ({ page, request }) => {
    await textAt(page, 20);
    w = await handoffWidget(request);
    await scriptedAnswers(page);
    const { panel } = await openChat(page, w.widget.id);
    await talk(panel);
    await page.evaluate(() => (window.scripted = true));
    await ask(panel, "Vorrei parlare con qualcuno");
    await page.waitForFunction(() => window.say);
    await page.evaluate(
      ([done]) => {
        window.say("message.started", { messageId: "msg_scripted" });
        window.say("message.delta", { messageId: "msg_scripted", text: done.message.content });
        window.say("handoff.proposed", { messageId: "msg_scripted", lang: "it", question: "Vuoi parlare con un operatore?", line: "La richiesta arriva a una persona del team.", yes: "Sì, parlare con un operatore", no: "No, continuare con l'assistente" });
        window.say("message.completed", done);
        window.say("run.completed", { usage: null });
      },
      [complete("Posso passare la richiesta all'ufficio.")],
    );
    await page.route(/\/handoff$/, (r) => r.fulfill({ json: { message: "Ho inoltrato la tua richiesta all'ufficio.", url: null } }));
    const yes = panel.getByRole("button", { name: "Sì, parlare con un operatore" });
    await expect(yes).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(600);
    await watch(panel);
    await yes.click();
    await expect(panel.locator(".ga-handoff")).toBeInViewport({ ratio: 1 });
    const seen = await frames(page);
    expect(new Set(seen.map((s) => s.top)).size, JSON.stringify(seen)).toBeLessThanOrEqual(2);
    expect(seen.some((s) => s.button)).toBe(false);
  });
});

const PEOPLE = ["Maria Rossi", "Alessandra Montefiorino R", "Bartolomeo Quattrocchi-Ferri"];
const SAYS = { it: (n) => `Risponde ${n}`, en: (n) => `You're talking to ${n}`, de: (n) => `${n} antwortet Ihnen`, fr: (n) => `${n} vous répond` };
const TEAM = { it: "Persona del team", en: "Person from the team", de: "Person aus dem Team", fr: "Personne de l’équipe" };

/** The conversation begun in the panel in `lang`, so a person can take it over; its id. */
async function begun(page, panel, lang) {
  await page.goto(`/demo?widget=${w.widget.id}&locale=${lang}`);
  await page.locator(".ga-launcher").click();
  await expect(panel).toHaveClass(/ga-open/);
  await ask(panel, "Ciao");
  await expect(panel.locator(".ga-msg-assistant .ga-meta time")).toBeAttached({ timeout: 15_000 });
  return w.conversation(page);
}
/** The lines of the header's title as drawn: their words' widths, and whether any of it is out of the title's room. */
const titleLines = (title) =>
  title.evaluate((h) => {
    const text = [...h.childNodes].find((n) => n.nodeType === 3);
    const r = document.createRange();
    r.selectNodeContents(text);
    const room = h.closest(".ga-title-text").getBoundingClientRect();
    const boxes = [...r.getClientRects()];
    return {
      lines: Object.values(Object.groupBy(boxes, (b) => Math.round(b.top))).map((l) => Math.round(l.reduce((n, b) => n + b.width, 0))),
      cut: h.scrollHeight > h.clientHeight + 1 || boxes.some((b) => b.left < room.left - 1 || b.right > room.right + 1 || b.top < room.top - 2 || b.bottom > room.bottom + 2),
    };
  });

for (const [use, size] of [
  [{ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, 20],
  [{ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true }, 20],
  [{ viewport: { width: 1280, height: 800 } }, 16],
])
  for (const preset of ["default", "institutional"])
    test.describe(`${use.viewport.width}x${use.viewport.height}, text ${size}, ${preset}`, () => {
      test.use(use);
      for (const [lang, says] of Object.entries(SAYS))
        test(`while a person answers the header's title is that person, whole, and its height stays (${lang})`, async ({ page, request }) => {
          await textAt(page, size);
          w = await handoffWidget(request, {}, { theme: { preset, ...(lang === "fr" ? { subtitle: "Du lundi au vendredi" } : {}) } });
          const panel = page.locator(".ga-panel");
          const id = await begun(page, panel, lang);
          const title = panel.locator(".ga-title-text:not(.ga-idle) h2");
          const headset = panel.locator(".ga-header > button:not([data-role]):not(.ga-expand)");
          const assistant = await title.textContent();
          await expect(headset).toBeVisible();
          await watch(panel);
          for (const name of PEOPLE) {
            await w.admin("POST", `/conversations/${id}/assign`, { displayName: name });
            // The whole sentence read out, the name alone seen, every letter of it, on two lines at most, none a stub.
            await expect(title).toHaveText(says(name));
            const { lines, cut } = await titleLines(title);
            expect([name, cut]).toEqual([name, false]);
            expect(lines.length, name).toBeLessThanOrEqual(2);
            if (lines.length === 2) expect(Math.min(...lines) / Math.max(...lines), `${name} ${lines}`).toBeGreaterThan(0.4);
            await expect(headset).toBeHidden();
            await expect(panel).toHaveAttribute("aria-label", assistant);
          }
          // One line of name: who it is under it, whole too.
          await w.admin("POST", `/conversations/${id}/assign`, { displayName: PEOPLE[0] });
          const under = panel.locator(".ga-by .ga-subtitle");
          await expect(under).toHaveText(TEAM[lang]);
          if ((await titleLines(title)).lines.length === 1) {
            await expect(under).toBeInViewport({ ratio: 1 });
            expect(await under.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
          }
          await w.admin("POST", `/conversations/${id}/release`, { resolve: true });
          await expect(title).toHaveText(assistant);
          await expect(headset).toBeVisible();
          expect([...new Set((await frames(page)).map((s) => s.header))]).toHaveLength(1);
        });
    });

for (const viewport of [{ width: 640, height: 360 }, { width: 360, height: 460 }])
  test.describe(`a low window, ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });
    for (const preset of ["default", "institutional"])
      test(`the header keeps its height while a person answers, and cuts no word of the name (${preset})`, async ({ page, request }) => {
        await textAt(page, 20);
        w = await handoffWidget(request, {}, { theme: { preset } });
        const panel = page.locator(".ga-panel");
        const id = await begun(page, panel, "it");
        const title = panel.locator(".ga-title-text:not(.ga-idle) h2");
        await watch(panel);
        await w.admin("POST", `/conversations/${id}/assign`, { displayName: PEOPLE[2] });
        await expect(title).toHaveText(SAYS.it(PEOPLE[2]));
        // Each line is wholly in the header's room or wholly out of it.
        const halves = await title.evaluate((h) => {
          const r = document.createRange();
          r.selectNodeContents([...h.childNodes].find((n) => n.nodeType === 3));
          const room = h.closest(".ga-title-text").getBoundingClientRect();
          return [...r.getClientRects()].filter((b) => b.top < room.bottom - 4 && b.bottom > room.bottom + 4).length;
        });
        expect(halves).toBe(0);
        await w.admin("POST", `/conversations/${id}/release`, { resolve: true });
        await expect(title).toContainText("Ufficio relazioni");
        expect([...new Set((await frames(page)).map((s) => s.header))]).toHaveLength(1);
      });
  });

const ANSWER =
  "Per rinnovare la **carta d'identità elettronica** serve un appuntamento.\n\n### Documenti\n\n- la carta scaduta;\n- una **fototessera recente**, a colori;\n\nPuoi [prenotare online](https://www.comune.example.it/prenota) o usare il codice `CIE-3`.\n\n1. Scegli il giorno;\n2. *Conferma* l'orario.\n\n| Giorno | Orario |\n|---|---|\n| Lunedì | 9:00 |\n\nServono entrambi i genitori.";

test("an answer shows none of its signs while it is written, nor once stopped", async ({ page, request }) => {
  w = await handoffWidget(request);
  await scriptedAnswers(page);
  const { panel } = await openChat(page, w.widget.id);
  await page.evaluate(() => (window.scripted = true));
  await ask(panel, "Come rinnovo la carta?");
  await page.waitForFunction(() => window.say);
  const answer = panel.locator(".ga-msg-assistant .ga-content");
  const signs = await page.evaluate(async (text) => {
    const root = document.querySelector("[data-m-ai-a]").shadowRoot;
    const found = [];
    window.say("message.started", { messageId: "msg_scripted" });
    for (const piece of text.match(/[\s\S]{1,3}/g)) {
      window.say("message.delta", { messageId: "msg_scripted", text: piece });
      for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
      const words = root.querySelector(".ga-msg-assistant .ga-content");
      const shown = words?.innerText ?? "";
      if (/[*`#|[\]]|(^|\n)\s*(-|\d+[.)]?)\s*($|\n)/.test(shown) || [...(words?.querySelectorAll("li") ?? [])].some((li) => !li.textContent.trim())) found.push(shown.slice(-40));
    }
    return found;
  }, ANSWER);
  expect(signs).toEqual([]);
  const written = await answer.innerText();
  await page.evaluate((d) => window.say("message.completed", d), complete(ANSWER));
  await expect(panel.locator(".ga-msg-assistant .ga-copy")).toBeAttached();
  expect(await answer.innerText()).toBe(written);

  await page.evaluate(() => (window.say("run.completed", { usage: null }), (window.say = null)));
  await ask(panel, "E poi?");
  await page.waitForFunction(() => window.say);
  await page.evaluate(() => (window.say("message.started", { messageId: "msg_2" }), window.say("message.delta", { messageId: "msg_2", text: "Servono **entrambi i" })));
  await expect(answer.last()).toHaveText("Servono entrambi i");
  await panel.getByRole("button", { name: "Interrompi la risposta" }).click();
  await expect(panel.locator(".ga-note")).toBeVisible();
  await expect(answer.last()).toHaveText("Servono entrambi i");
  await expect(answer.last().locator("strong")).toHaveText("entrambi i");
});

for (const [where, width, size] of [["a phone", 320, 16], ["a phone with text at 125 %", 320, 20], ["a computer", 1280, 16]])
  test(`the confirmation card: a long title leaves its value room, ${where}`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 720 });
    await textAt(page, size);
    await scriptedAnswers(page);
    w = await handoffWidget(request);
    const { panel } = await openChat(page, w.widget.id);
    await page.evaluate(() => (window.scripted = true));
    await ask(panel, "Vorrei segnalare un lampione spento.");
    await page.waitForFunction(() => window.say);
    const value = "Il lampione davanti alla scuola è spento da una settimana e la strada è buia. ".repeat(13).slice(0, 1000);
    await page.evaluate(([value]) => {
      window.say("message.started", { messageId: "msg_scripted" });
      const labels = { text: "Descrizione dettagliata del problema da segnalare all'ufficio", papers: "Documentazione", where: "Via" };
      window.say("tool.input_required", { callId: "c1", name: "report", title: "Nuova segnalazione", kind: "confirmation", input: { text: value, identificativo_della_segnalazione_precedente_collegata: "12", papers: "Una foto", where: "Via Roma" }, labels, timeoutMs: 60_000 });
    }, [value]);
    const card = panel.locator(".ga-confirm");
    await expect(card.locator("dd").first()).toHaveText(value.trim());
    const [list, title, words, long, papers] = await Promise.all([card.locator("dl"), card.locator("dt").first(), card.locator("dd").first(), card.locator("dt").nth(1), card.locator("dt").nth(2)].map((l) => l.boundingBox()));
    expect(words.width).toBeGreaterThan(list.width / 2);
    // The title is read whole, beside its value and inside the card.
    expect(title.x + title.width).toBeLessThanOrEqual(words.x);
    expect(await card.evaluate((c) => c.scrollWidth - c.clientWidth)).toBeLessThanOrEqual(0);
    // A title of one very long word goes on under itself, and an ordinary word is not cut.
    expect(long.height).toBeGreaterThan(papers.height);
    expect(long.x + long.width).toBeLessThanOrEqual(words.x);
    if (size === 16) expect(papers.height).toBeLessThan(2 * size);
    // A short title keeps its words on one line.
    expect((await card.locator("dt").last().boundingBox()).height).toBeLessThan(2 * size);
  });

test("the open menu lies under every line of the header's title", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await textAt(page, 20);
  w = await handoffWidget(request, {}, { theme: { preset: "institutional", aiNotice: "off" } });
  const { panel } = await openChat(page, w.widget.id);
  const text = await panel.locator(".ga-title-text").boundingBox();
  await panel.locator("[aria-haspopup=menu]").click();
  const menu = await panel.locator(".ga-menu").boundingBox();
  expect(menu.y).toBeGreaterThanOrEqual(text.y + text.height);
});

test("the menu's words start on one line", async ({ page, request }) => {
  w = await handoffWidget(request);
  const { panel } = await openChat(page, w.widget.id);
  await talk(panel);
  await panel.locator("[aria-haspopup=menu]").click();
  const starts = await panel.locator(".ga-menu-item:visible").evaluateAll((items) =>
    items.map((i) => {
      const words = [...i.querySelectorAll("*"), i].flatMap((e) => [...e.childNodes]).find((n) => n.nodeType === 3 && n.data.trim());
      const r = document.createRange();
      r.selectNodeContents(words);
      return Math.round(r.getBoundingClientRect().left);
    }),
  );
  expect(starts.length).toBeGreaterThan(2);
  expect(new Set(starts).size, String(starts)).toBe(1);
});
