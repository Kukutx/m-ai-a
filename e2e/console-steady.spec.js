// The classic console over time (1.0.56): nothing on a page moves by itself. A still picture and a test that measures
// once never see a layout that jumps back and forth on every frame, which can live in a band of widths narrower than
// the steps other tests take: each page, the editors and an open request of every tab of the Inbox are read frame by
// frame (steady.js) at many window widths, then left alone while the page reads again. In Italian and English, with the
// installation's frame on and off, and with the scroll bars Windows shows (Chromium hides them without a window), as a
// bar that comes and goes is the other way a page loops.
import { randomBytes } from "node:crypto";
import { expect, menuViews, seed, signInAs, test, withTestDatabase } from "./helpers.js";
import { looping, record, said, settle } from "./steady.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Pages open at once, each with its own targets: the file's tests share one server, so the work is split inside each. */
const LANES = 6;
const HEIGHT = 790;
const range = (from, to, step) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);
/**
 * An open request: its header shows «Show all» when it finds a line cut (views/inbox.js measureWhy), so its widths go in
 * small steps, and each of the four tests starts its own a quarter of a step further on.
 */
const REQUEST = (quarter) => [890, 960 + 20 * quarter, 1120 + 24 * quarter, 1290 + 24 * quarter, ...range(1404 + 12 * quarter, 1530, 48), 1600 + 96 * quarter, 2576];
/**
 * Where the channels' bar of before 1.0.56, which measured how many fit, jumped on every frame: bands of four pixels, read
 * pixel by pixel. The views are a panel there now.
 */
const BANDS = [...range(1056, 1063, 1), ...range(1092, 1099, 1), ...range(1108, 1115, 1)];
/** The column of views shows the channels that fit its height (views/inbox.js fitChannels): from a low window to a high one. */
const HEIGHTS = (quarter) => range(560 + 5 * quarter, 960, 20);
/** Common screens, watched for a second each. */
const SCREENS = [1093, 1366, 1526, 1920, 2560];
const SECOND = [2, 60, 0];
/**
 * The other pages: the ranges between the breakpoints of the console's style sheets, and common screens; every second one
 * in a test, the others in the next.
 */
const COARSE = (quarter) => [700, 890, 940, 1024, 1110, 1190, 1281, 1366, 1440, 1526, 1760, 2210, 2576].filter((_, i) => i % 2 === quarter % 2);

const id = (prefix) => `${prefix}_E2EST${randomBytes(8).toString("hex").toUpperCase()}`;
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const made = { assistant: null, widgets: [], tenantId: null, user: null, requests: {} };
// A reason longer than any line of the header, one that fits a line of its own but not beside the wait, and a short one.
const LONG = "vorrei parlare con una persona dell'ufficio perché la domanda di iscrizione alla mensa scolastica risulta incompleta e non trovo dove allegare il documento richiesto";
const LINE = "Vorrei parlare con una persona della mensa";
const SHORT = "Vorrei parlare con una persona";

/** 8 by 8 pixels, generated: a plain logo and a plain picture for the installation's frame. */
const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPkyipkwAaYsIoOWgkAt78A9QnOwwEAAAAASUVORK5CYII=";
const PICTURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAJ0lEQVR4nGO8du+JiADvmw+f0UjGV+8+MmADTG8+fGZgYMAkB1QHALDvOK1flvhXAAAAAElFTkSuQmCC";
const FRAME = { background: PICTURE, backgroundWidth: 120, bandLogo: LOGO, bandLogoName: "Example City", bandLogo2: LOGO, bandLogo2Name: "Example Mark", footerText: "A project of", footerLogo: LOGO, footerLogoName: "Example Foundation" };

async function admin(request, method, path, data) {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
}
const setFrame = (request, on) => admin(request, "PATCH", "/settings/console-frame", on ? { enabled: true, ...FRAME } : { enabled: false, ...Object.fromEntries(Object.keys(FRAME).map((k) => [k, null])) });

test.describe.configure({ timeout: 300_000 });

test.beforeAll(async ({ request }) => {
  made.assistant = await admin(request, "POST", "/assistants", { name: `Sportello ${Date.now()}`, mainLanguage: "it" });
  // Enough channels for the Inbox's column to put some behind «More channels» (fitChannels).
  for (let i = 1; i <= 11; i++) {
    const name = i % 4 ? `Canale e2e ${i}` : `Canale e2e ${i} – Servizi demografici: Anagrafe, Stato civile ed Elettorale`;
    made.widgets.push((await admin(request, "POST", "/widgets", { name, assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget);
  }
  await withTestDatabase(async (sql) => {
    made.tenantId = (await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widgets[0].id}`)[0].tenant_id;
    const now = Date.now();
    const add = async (widget, age, conversationTitle, extra = {}) => {
      const cid = id("conv");
      const at = new Date(now - age);
      const row = { id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: made.widgets[widget].id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title: conversationTitle, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, ...extra };
      await sql`INSERT INTO conversations ${sql(row)}`;
      const says = [
        ["user", conversationTitle],
        ["assistant", "Ho passato la richiesta a una persona dell'ufficio."],
        ["user", `Grazie. ${LONG}, ${LONG}.`],
        ["assistant", "Una persona ti risponde qui."],
      ];
      for (const [i, [role, content]] of says.entries())
        await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role, content, status: "complete", created_at: new Date(at.getTime() + i * 1000) })}`;
      return cid;
    };
    /** Ended: by a person who answered at once (the longest words before the reason), or at the wait's limit. */
    const resolved = (age, by = "person") => {
      const end = new Date(now - age + 19 * MIN);
      return by === "person" ? { handoff_wait_ended_at: new Date(now - age + 20_000), handoff_resolved_at: end } : { handoff_wait_ended_at: end, handoff_resolved_at: end, handoff_expired_at: end };
    };
    // Each with a wait and a reason, and the name the person signed in answers with.
    made.requests = {
      "waiting, long reason": ["waiting", await add(0, 5 * HOUR + 25 * MIN, "Iscrizione alla mensa", { handoff_reason: LONG })],
      "waiting, one-line reason": ["waiting", await add(1, 5 * HOUR + 15 * MIN, "Iscrizione alla mensa", { handoff_reason: LINE })],
      "waiting, short reason": ["waiting", await add(3, 4 * HOUR, "Iscrizione alla mensa scolastica per l'anno prossimo: documenti", { handoff_reason: SHORT })],
      "unanswered, one-line reason": ["unanswered", await add(1, 75 * HOUR, "Certificato di residenza", { handoff_reason: LINE })],
      "resolved, long reason": ["resolved", await add(0, 26 * HOUR, "Carta d'identità", { handoff_reason: LONG, ...resolved(26 * HOUR, "limit") })],
      "resolved, one-line reason": ["resolved", await add(1, 28 * HOUR, "Carta d'identità", { handoff_reason: LINE, ...resolved(28 * HOUR) })],
      "resolved, short reason": ["resolved", await add(3, 27 * HOUR, "Carta d'identità elettronica di un minore residente all'estero", { handoff_reason: SHORT, ...resolved(27 * HOUR) })],
      "mine, long reason": ["mine", await add(2, 3 * HOUR, "Tributi", { handoff_reason: LONG })],
      "active, one-line reason": ["active", await add(2, 2 * HOUR, "Tributi: rateizzazione", { handoff_reason: LINE })],
    };
    // Two of those waiting have a limit: «ends at … if nobody joins» goes with the wait.
    for (const name of ["waiting, long reason", "waiting, one-line reason"])
      await sql`INSERT INTO handoff_waits (conversation_id, tenant_id, requested_at, expires_at) SELECT id, tenant_id, handoff_at, now() + interval '3 hours' FROM conversations WHERE id = ${made.requests[name][1]}`;
    for (let i = 0; i < 24; i++) await add(4 + (i % 6), 2 * HOUR + i * 7 * MIN, `Richiesta in attesa ${i + 1}`, i % 2 ? { handoff_reason: i % 4 === 1 ? LONG : SHORT } : {});
  });
});

test.afterAll(async ({ request }) => {
  await setFrame(request, false);
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id IN ${sql(made.widgets.map((w) => w.id))}`);
  for (const w of made.widgets) await admin(request, "DELETE", `/widgets/${w.id}`);
  if (made.assistant) await admin(request, "DELETE", `/assistants/${made.assistant.id}`);
});

/** What people keep open: the Inbox, and every page of the menu, the two outside it, the editors and a conversation. */
const inbox = (quarter) => [
  ...Object.entries(made.requests).map(([name, [tab, cid]]) => ({ name: `inbox, ${name}`, hash: `#/inbox?tab=${tab}&c=${cid}`, widths: REQUEST(quarter), polls: 9000 })),
  { name: "inbox, its list", hash: "#/inbox?tab=waiting", widths: SCREENS, frames: SECOND, polls: 0 },
  { name: "inbox, a request", hash: `#/inbox?tab=waiting&c=${made.requests["waiting, long reason"][1]}`, widths: SCREENS, frames: SECOND, polls: 0 },
  { name: "inbox, the channels", hash: "#/inbox?tab=waiting", widths: BANDS, frames: [1, 5, 0], polls: 0 },
  { name: "inbox, the channels in a window 1366 px wide", hash: "#/inbox?tab=waiting", heights: HEIGHTS(quarter), frames: [1, 5, 0], polls: 0 },
];
const pages = (quarter, views) => [
  ...[...views, "account", "replies"].map((v) => ({ name: v, hash: `#/${v}`, widths: COARSE(quarter), polls: v === "inbox" ? 9000 : 2000 })),
  { name: "an assistant", hash: `#/assistants?open=${made.assistant.id}`, dialog: true, widths: COARSE(quarter), polls: 2000 },
  { name: "a widget", hash: `#/widgets?open=${made.widgets[0].id}`, dialog: true, widths: COARSE(quarter), polls: 2000 },
  { name: "a conversation", hash: "#/conversations", dialog: true, open: (shown) => shown.locator("tbody .cell-btn").first().click(), widths: COARSE(quarter), polls: 2000 },
];

/** Opens a target in a laptop's window and waits until nothing changes any more. */
async function show(page, t) {
  await page.setViewportSize({ width: 1366, height: HEIGHT });
  // An address already open would not open again.
  if (page.url().endsWith(t.hash)) await page.goto("about:blank");
  await page.goto(`/admin/${t.hash}`);
  const shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${t.hash}"]`);
  await expect(shown, t.name).toBeVisible({ timeout: 30_000 });
  await expect(shown.locator(".loading"), t.name).toHaveCount(0);
  if (t.open) await t.open(shown);
  if (t.dialog) {
    await expect(page.locator("dialog[open]"), t.name).toBeVisible();
    await expect(page.locator("dialog[open] .loading"), t.name).toHaveCount(0);
  }
  return settle(page);
}

/**
 * Runs `work(page, target)` over every target, on several pages at once, each signed in as the same person; gives the
 * lines `work` returned. `bars`: a browser of its own that shows scroll bars. `stopClock`: the time of day stands still
 * (timers run), so «waiting for 5 min» does not become 6 while the page is watched.
 */
async function everywhere({ playwright, browser, baseURL }, testInfo, { lang, bars, targets, stopClock = false }, work) {
  const own = bars ? await playwright.chromium.launch({ ...testInfo.project.use.launchOptions, ignoreDefaultArgs: ["--hide-scrollbars"] }) : null;
  const contexts = [];
  // A context for each page: the pages of one share its connections to the server, and each open request keeps one
  // open (its events), so with six in one context nothing else would load.
  const open = async () => {
    contexts.push(await (own ?? browser).newContext({ baseURL, viewport: { width: 1366, height: HEIGHT } }));
    if (stopClock)
      await contexts.at(-1).addInitScript(() => {
        const Real = Date;
        const at = Real.now();
        window.Date = class extends Real {
          constructor(...args) {
            super(...(args.length ? args : [at]));
          }
          static now() {
            return at;
          }
        };
      });
    return contexts.at(-1).newPage();
  };
  try {
    const first = await open();
    const user = await signInAs(first, "owner", { lang });
    // One request of theirs in Mine and one in Active.
    await withTestDatabase(
      (sql) => sql`UPDATE conversations SET mode = 'human', assignee_id = ${user}, assignee_name = 'Owner Example', assigned_at = handoff_at + interval '10 minutes', handoff_wait_ended_at = handoff_at + interval '10 minutes'
        WHERE id IN ${sql([made.requests["mine, long reason"][1], made.requests["active, one-line reason"][1]])}`,
    );
    const token = await first.evaluate(() => sessionStorage.getItem("m-ai-a-admin-key"));
    const bar = await first.evaluate(() => {
      const box = Object.assign(document.createElement("div"), { style: "width:100px;height:100px;overflow-y:scroll;position:fixed" });
      document.body.append(box);
      const width = box.offsetWidth - box.clientWidth;
      box.remove();
      return width;
    });
    expect(bar > 0, "scroll bars that take room").toBe(bars);
    const queue = targets(await menuViews(first));
    const lines = [];
    const lane = async (page) => {
      for (let t = queue.shift(); t; t = queue.shift()) lines.push(...(await work(page, t)));
    };
    const other = async () => {
      const page = await open();
      await page.addInitScript(([l, k]) => {
        if (window.origin === "null") return;
        localStorage.setItem("m-ai-a-admin-lang", l);
        sessionStorage.setItem("m-ai-a-admin-key", k);
      }, [lang, token]);
      return lane(page);
    };
    await Promise.all([lane(first), ...Array.from({ length: LANES - 1 }, other)]);
    return lines;
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
    await own?.close();
  }
}

/** Widths next to each other in the list with a loop, as one range each: [from, to, the loop in its middle]. */
const spans = (all, loops) =>
  all
    .reduce((runs, w, i) => (loops.has(w) ? (i && loops.has(all[i - 1]) ? runs.at(-1).push(w) : runs.push([w])) && runs : runs), [])
    .map((run) => [run[0], run.at(-1), run[run.length >> 1]]);

// Every pair of language, frame and scroll bars, in four rounds; the Inbox and the other pages each in a test of its own.
for (const [quarter, { lang, frame, bars }] of [
  { lang: "it", frame: true, bars: true },
  { lang: "en", frame: false, bars: true },
  { lang: "en", frame: true, bars: false },
  { lang: "it", frame: false, bars: false },
].entries()) {
  for (const [what, some] of [
    ["the Inbox", inbox],
    ["another page", pages],
  ])
    test(`at no window width does ${what} keep moving: in ${lang}, frame ${frame ? "on" : "off"}, scroll bars ${bars ? "shown" : "hidden"}`, async ({ playwright, browser, baseURL, request }, testInfo) => {
      await setFrame(request, frame);
      const found = await everywhere({ playwright, browser, baseURL }, testInfo, { lang, bars, targets: (views) => some(quarter, views) }, async (page, t) => {
        await show(page, t);
        const loops = new Map();
        const [sizes, side] = t.heights ? [t.heights, "high"] : [t.widths, "wide"];
        for (const size of sizes) {
          await page.setViewportSize(t.heights ? { width: 1366, height: size } : { width: size, height: HEIGHT });
          // Two frames to lay out the new size, then eight (with them about 170 ms) in which it must hold.
          const r = await page.evaluate(record, t.frames ?? [2, 8, 0]);
          const [first, ...others] = looping(r);
          if (first) loops.set(size, `in ${r.moved} of ${r.frames} frames: ${said(first)}${others.length ? `, and ${others.length} more elements` : ""}`);
        }
        return spans(sizes, loops).map(([from, to, at]) => `${t.name}, ${from === to ? from : `${from}–${to}`} px ${side}; at ${at}, ${loops.get(at)}`);
      });
      expect(found, "pages that keep moving by themselves").toEqual([]);
    });
}

test("left alone while it reads again, no page moves", async ({ playwright, browser, baseURL, request }, testInfo) => {
  await setFrame(request, true);
  const found = await everywhere({ playwright, browser, baseURL }, testInfo, { lang: "it", bars: true, stopClock: true, targets: (views) => [...inbox(0), ...pages(0, views)] }, async (page, t) => {
    if (!t.polls) return [];
    if (!(await show(page, t))) return [`${t.name}: never still after opening`];
    const r = await page.evaluate(record, [0, 10, t.polls]);
    return r.changed.length ? [`${t.name}, in ${r.moved} of ${r.frames} frames: ${r.changed.slice(0, 3).map(said).join("; ")}${r.changed.length > 3 ? `, and ${r.changed.length - 3} more elements` : ""}`] : [];
  });
  expect(found, "what moved with nobody touching the page").toEqual([]);
});
