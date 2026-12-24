// Throw-away: what each role is told and which buttons it gets, in the classic console (REV4 …).
import { mkdirSync } from "node:fs";
import { expect, openPage, signInAs, test } from "./helpers.js";
const say = (...x) => console.log("REV4", ...x.map((v) => (typeof v === "string" ? v : JSON.stringify(v))));
mkdirSync("shots", { recursive: true });
const CASES = {
  agent: [["hours", "siamo aperti sabato?"], ["inbox", "siamo aperti sabato?"], ["inbox", "come aggiungo un collega"], ["inbox", "chi ha cancellato il messaggio"], ["inbox", "caricare un pdf nella risposta"], ["inbox", "ho chiuso per sbaglio una richiesta"], ["inbox", "grazie"], ["inbox", "cambiare il titolo della richiesta"]],
  viewer: [["overview", "quante conversazioni ieri"], ["overview", "dove leggo la chat di ieri"], ["knowledge", "che siti legge l'assistente"], ["overview", "Come si apre"]],
  editor: [["widgets", "dove trovo il codice da dare al webmaster"], ["knowledge", "il pc è lento, chi chiamo?"], ["conversations", "chi ha risposto qui"]],
};
for (const [role, list] of Object.entries(CASES))
  test(`told to ${role}`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await signInAs(page, role, { lang: "it" });
    for (const [view, q] of list) {
      await openPage(page, view);
      if (!(await page.locator(".help-panel:not([hidden])").count())) await page.locator(".side .help-open").click();
      if (await page.locator(".help-new").isVisible()) await page.locator(".help-new").click();
      const b = page.locator("#help-q"); await b.fill(q); await b.press("Enter");
      await expect(page.locator(".help-panel .help-waiting")).toHaveCount(0);
      const turn = page.locator(".help-turn").last();
      say(role, view, `«${q}» →`, (await turn.innerText()).replace(/\s+/g, " ").slice(0, 700), "links", await turn.locator("a.btn").evaluateAll((els) => els.map((e) => `${e.textContent}=${e.getAttribute("href")}`)));
      if (q.startsWith("siamo") && view === "inbox") {
        await page.screenshot({ path: `shots/r4-${role}.png` });
        const link = turn.locator("a.btn").first();
        if (await link.count()) { await link.click(); await page.waitForTimeout(700); say("after the button:", page.url().split("#")[1], (await page.locator("section.page").first().innerText()).replace(/\s+/g, " ").slice(0, 160)); }
      }
    }
  });
