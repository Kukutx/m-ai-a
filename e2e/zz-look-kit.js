// Looking at the Help panel by eye: pictures, films (one picture a frame) and what moves, read on every frame. Not a test.
import { mkdirSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { seed, withTestDatabase } from "./helpers.js";
export const OUT = "look";
mkdirSync(`${OUT}/film`, { recursive: true });
export const log = (...a) => console.log("@", ...a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))));
export const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 82, caret: "hide" }).then(() => log("shot", name));
export const clock = () => { const t0 = Date.now(); let n = 0; return { press: (what) => log(`   [${++n}] ${((Date.now() - t0) / 1000).toFixed(1)} s  ${what}`), note: (what) => log(`       ${((Date.now() - t0) / 1000).toFixed(1)} s  ${what}`), n: () => n }; };

/** Every frame the browser draws, as pictures: `stop()` writes them, at most one each `every` ms. */
export async function film(page, name, { every = 0, width = 1100 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const got = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => { got.push([metadata.timestamp * 1000, data]); void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {}); });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 50, maxWidth: width, maxHeight: width, everyNthFrame: 1 });
  return async () => {
    await page.waitForTimeout(80);
    await cdp.send("Page.stopScreencast").catch(() => {});
    mkdirSync(`${OUT}/film/${name}`, { recursive: true });
    let last = -1e9; let n = 0;
    for (const [t, data] of got) { if (t - last < every) continue; last = t; n++; writeFileSync(`${OUT}/film/${name}/${String(Math.round(t - got[0][0])).padStart(6, "0")}.jpg`, Buffer.from(data, "base64")); }
    log("film", name, `${n} of ${got.length} frames`);
  };
}

/** What moves, on every frame from now to `stop()`: each change once, with its ms. */
export async function watch(page) {
  await page.evaluate(() => {
    const w = (window.__w = { on: true, seen: [], t0: performance.now() });
    const box = (q) => { const el = [...document.querySelectorAll(q)].find((x) => x.checkVisibility()); if (!el) return null; const r = el.getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`; };
    const read = () => { if (!w.on) return; const now = JSON.stringify({ menu: box(".side-col, [data-slot=side-menu], nav"), help: box("#help-panel"), h1: box("section.page:not(.pending) h1, main h1"), list: box(".ib-listpane"), pane: box(".ib-pane"), card: box("section.page:not(.pending) .card, main table"), y: Math.round(scrollY) }); if (w.seen.at(-1)?.[1] !== now) w.seen.push([Math.round(performance.now() - w.t0), now]); requestAnimationFrame(read); };
    read();
  });
  return async () => { const seen = await page.evaluate(() => ((window.__w.on = false), window.__w.seen)); for (const [t, s] of seen) log(`     ${String(t).padStart(5)} ms ${s}`); return seen; };
}

/** The last answer as it reads, with what can be pressed in it. */
export const said = (page) => page.evaluate(() => { const t = [...document.querySelectorAll("#help-panel .help-turn, #help-panel [data-turn]")].at(-1); return t ? t.innerText.replace(/\n+/g, " | ") : "(no turn)"; });
/** The names in bold of the last answer: where each is on the page beside it, as words, or only as the name of a picture. */
export const names = (page) =>
  page.evaluate(() => {
    const turn = [...document.querySelectorAll("#help-panel .help-turn, #help-panel [data-turn]")].at(-1);
    const bold = [...new Set([...(turn?.querySelectorAll(".help-first strong, .help-text strong, strong") ?? [])].map((x) => x.textContent.trim()))];
    const all = [...document.querySelectorAll("body *")].filter((el) => !el.closest("#help-panel") && el.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
    const eq = (a, b) => typeof a === "string" && a.replace(/\s+/g, " ").trim() === b;
    return bold.map((name) => {
      const words = all.filter((el) => eq(el.innerText, name)).at(-1);
      const label = all.find((el) => eq(el.getAttribute("aria-label"), name) || eq(el.title, name) || eq(el.dataset?.tip, name));
      const el = words ?? label;
      if (!el) return `${name}: NOT on the page now`;
      const r = el.getBoundingClientRect(); const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]; const top = document.elementFromPoint(x, y);
      const where = y < 0 || y > innerHeight || x < 0 || x > innerWidth ? "out of the window" : top && (el.contains(top) || top.contains(el)) ? "in sight" : `covered by ${top?.className || top?.tagName}`;
      return `${name}: ${words ? "words" : "ONLY a picture with this name"}, ${where} (${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)})`;
    });
  });
/** Whether the last answer can still be read and used: what stands over it, and whether it is out of reach. */
export const readable = (page) =>
  page.evaluate(() => {
    const p = document.querySelector("#help-panel"); if (!p?.checkVisibility()) return "the panel is not on screen";
    const t = [...p.querySelectorAll(".help-turn, [data-turn]")].at(-1) ?? p; const r = t.getBoundingClientRect(); const x = r.x + 60, y = Math.max(r.y, 0) + 60; const top = document.elementFromPoint(x, y);
    const dlg = document.querySelector("dialog:modal"); const d = dlg?.getBoundingClientRect(); const pr = p.getBoundingClientRect();
    return { over: top && p.contains(top) ? "nothing over it" : `${top?.tagName}.${String(top?.className).slice(0, 40)}`, modal: !!dlg, blur: dlg ? getComputedStyle(dlg, "::backdrop").backdropFilter + " " + getComputedStyle(dlg, "::backdrop").backgroundColor : null, dialog: d ? `${Math.round(d.x)},${Math.round(d.y)} ${Math.round(d.width)}x${Math.round(d.height)}` : null, panel: `${Math.round(pr.x)}-${Math.round(pr.right)}` };
  });

const MIN = 60_000;
const id = (prefix) => `${prefix}_E2EIS${randomBytes(8).toString("hex").toUpperCase()}`;
export const made = {};
export const api = (request, state) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed(state).adminKey}` }, ...(data === undefined ? {} : { data }) });
  if (!res.ok()) throw new Error(`${method} ${path}: ${await res.text()}`);
  return res.status() === 204 ? null : res.json();
};
const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPkyipkwAaYsIoOWgkAt78A9QnOwwEAAAAASUVORK5CYII=";
const PICTURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAJ0lEQVR4nGO8du+JiADvmw+f0UjGV+8+MmADTG8+fGZgYMAkB1QHALDvOK1flvhXAAAAAElFTkSuQmCC";
export const FRAME = { enabled: true, background: PICTURE, backgroundWidth: 120, bandLogo: LOGO, bandLogoName: "Example City", footerText: "Progetto di", footerLogo: LOGO, footerLogoName: "Example Foundation" };
export const NO_FRAME = { ...Object.fromEntries(Object.keys(FRAME).map((k) => [k, null])), enabled: false };

const TALK = [
  ["Come richiedo la palestra comunale?", "Per usare la palestra comunale in orario serale serve una domanda di assegnazione dello spazio. Per le palestre delle scuole la domanda si presenta entro il 30 giugno, con lo statuto dell'associazione, la copertura assicurativa e il calendario delle attività. La tariffa oraria dipende dalla fascia e dal tipo di attività.", "Siamo un'associazione nuova, possiamo chiedere lo spazio anche ad anno iniziato?", "La guida non dice che cosa succede per le domande arrivate dopo il 30 giugno: può rispondere l'ufficio sport."],
  ["Cambio di residenza per due persone", "Il cambio di residenza si dichiara entro 20 giorni dal trasferimento, anche online con SPID o CIE.", "Uno dei due è minorenne: serve qualcosa in più?", "Per i minori serve il consenso dell'altro genitore, se non si trasferisce."],
  ["Rimborso della mensa scolastica", "Il rimborso si chiede con il modulo che trova nella pagina dei servizi scolastici.", "Il modulo non si apre", "Mi dispiace. Può descrivere che cosa vede?"],
  ["Passo carrabile: a che punto è la pratica?", "Non posso vedere lo stato delle pratiche personali.", "Posso parlare con qualcuno?", "Certo, passo la richiesta all'ufficio."],
  ["Certificato di nascita per l'estero", "Per l'estero serve l'estratto plurilingue, che rilascia l'ufficio di stato civile.", "Quanto tempo ci vuole?", "Di solito il rilascio è immediato allo sportello."],
];
/** Requests as people make them, invented, waiting for a person. */
export async function fill(request) {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: "Assistente del Comune", mainLanguage: "it" });
  made.widget = (await admin("POST", "/widgets", { name: "Sito del Comune", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
  await admin("PUT", "/team-settings", { label: "offices" });
  const mate = (await admin("POST", "/users", { email: `collega-${Date.now()}@example.com`, name: "Collega Example", role: "agent" })).id;
  for (const name of ["Tributi", "Anagrafe"]) await admin("POST", "/teams", { name, description: "", memberIds: [mate] });
  await withTestDatabase(async (sql) => { [{ tenant_id: made.tenant }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`; });
  made.ids = [];
  for (const [i, talk] of TALK.entries()) made.ids.push(await add(talk, 12 + i * 47));
}
export async function add([title, ...lines], minutes) {
  const at = new Date(Date.now() - minutes * MIN); const cid = id("conv");
  await withTestDatabase(async (sql) => {
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenant, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_asked_at: at, handoff_notified_at: at, handoff_reason: "Vorrei parlare con una persona" })}`;
    for (const [k, content] of [title, ...lines, "Vorrei parlare con una persona"].entries())
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenant, conversation_id: cid, role: k % 2 ? "assistant" : "user", content, status: "complete", created_at: new Date(at.getTime() + k * 1000) })}`;
  });
  return cid;
}
