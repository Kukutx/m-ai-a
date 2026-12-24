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

const PEOPLE = ["Maria Rossi", "Alessandra Montefiorino R"];
const SAYS = { it: (n) => `Risponde ${n}`, en: (n) => `You're talking to ${n}`, de: (n) => `${n} antwortet Ihnen`, fr: (n) => `${n} vous répond` };
for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 640 }])
  for (const preset of ["default", "institutional"])
    test.describe(`${viewport.width}x${viewport.height} with text at 125 %, ${preset}`, () => {
      test.use({ viewport, hasTouch: true, isMobile: true });
      for (const [lang, says] of Object.entries(SAYS))
        test(`the header names the whole person who answers and keeps its height (${lang})`, async ({ page, request }) => {
          await textAt(page, 20);
          w = await handoffWidget(request, {}, { theme: { preset, ...(lang === "fr" ? { subtitle: "Du lundi au vendredi" } : {}) } });
          await page.goto(`/demo?widget=${w.widget.id}&locale=${lang}`);
          await page.locator(".ga-launcher").click();
          const panel = page.locator(".ga-panel");
          await expect(panel).toHaveClass(/ga-open/);
          await ask(panel, "Ciao");
          await expect(panel.locator(".ga-msg-assistant .ga-meta time")).toBeAttached({ timeout: 15_000 });
          const id = await w.conversation(page);
          await watch(panel);
          const status = panel.locator(".ga-title-text:not(.ga-idle) .ga-subtitle");
          for (const name of PEOPLE) {
            await w.admin("POST", `/conversations/${id}/assign`, { displayName: name });
            // Read out as a sentence, the name alone seen, every letter of it.
            await expect(status).toHaveText(says(name));
            const cut = await status.evaluate((s, name) => {
              const text = [...s.childNodes].find((n) => n.nodeType === 3 && n.data.includes(name));
              const r = document.createRange();
              r.setStart(text, text.data.indexOf(name));
              r.setEnd(text, text.data.indexOf(name) + name.length);
              const room = s.closest(".ga-title-text").getBoundingClientRect();
              return [...r.getClientRects()].some((b) => b.left < room.left - 1 || b.right > room.right + 1 || b.top < room.top - 2 || b.bottom > room.bottom + 2) || s.scrollHeight > s.clientHeight + 1 || s.scrollWidth > s.clientWidth + 1;
            }, name);
            expect(cut, name).toBe(false);
          }
          await w.admin("POST", `/conversations/${id}/release`, { resolve: true });
          await expect(status.filter({ hasText: PEOPLE[1] })).toHaveCount(0);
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
