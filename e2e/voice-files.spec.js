import { expect, expectAccessible, openPage, seed, signIn, test } from "./helpers.js";
import { handoffWidget, openChat } from "./handoff-widget.js";

// Dictation and files (1.0.50) as a visitor meets them on a website (the demo page, in Italian), and files sent to a
// person as the team sees them in the console. The browser's own speech service needs a microphone and a network
// service, so the page gets one the test drives, with the same events.

/** Installed before the page's scripts: window.__speech is the recognizer the chat started last. */
function scriptedSpeech() {
  class Recognition {
    constructor() {
      this.continuous = false;
      this.interimResults = false;
      this.lang = "";
      this.heard = [];
      this.calls = [];
      window.__speech = this;
    }
    start() {
      this.calls.push("start");
    }
    /** Like the browser: the words heard so far become final, then it ends. */
    stop() {
      this.calls.push("stop");
      const last = this.heard.at(-1);
      if (last && !last[1]) {
        last[1] = true;
        this.emit();
      }
      setTimeout(() => this.onend?.(), 0);
    }
    /** Like the browser: it ends without handing over anything more. */
    abort() {
      this.calls.push("abort");
      setTimeout(() => this.onend?.(), 0);
    }
    emit() {
      const results = this.heard.map(([text, isFinal]) => Object.assign([{ transcript: text, confidence: 0.9 }], { isFinal }));
      this.onresult?.({ resultIndex: 0, results });
    }
    /** Words heard: they replace the last result while it is not final, as the browser's results do. */
    hear(text, isFinal) {
      const last = this.heard.at(-1);
      if (last && !last[1]) this.heard.pop();
      this.heard.push([text, isFinal]);
      this.emit();
    }
  }
  window.SpeechRecognition = Recognition;
}

const hear = (page, text, isFinal) => page.evaluate(([t, f]) => window.__speech.hear(t, f), [text, isFinal]);

test("dictation listens until Done, keeps what the visitor types, and sends only what is in the box", async ({ page, request }) => {
  // The answer comes from the offline mode, which takes long on a busy machine.
  test.setTimeout(90_000);
  const w = await handoffWidget(request);
  try {
    await w.admin("PATCH", `/widgets/${w.widget.id}`, { features: { voice: true } });
    await page.addInitScript(scriptedSpeech);
    // The clock stands still, so a slow machine never reaches the silence limit (its own unit test covers it).
    await page.clock.setFixedTime(new Date());
    const { panel } = await openChat(page, w.widget.id);
    const input = panel.getByRole("textbox");
    const mic = panel.getByRole("button", { name: "Detta la domanda" });
    const bar = panel.locator(".ga-dictation");
    await expect(bar).toBeHidden();

    await mic.click();
    await expect(bar).toBeVisible();
    await expect(bar.getByRole("status")).toHaveText("Ti ascolto…");
    await hear(page, "orari dell'anagrafe", false);
    await expect(input).toHaveValue("orari dell'anagrafe");
    await expectAccessible(page);
    await expect(bar).toBeVisible();
    await panel.getByRole("button", { name: "Fatto" }).click();
    await expect(bar).toBeHidden();
    await expect(input).toHaveValue("orari dell'anagrafe");
    await expect(mic).toHaveAttribute("aria-pressed", "false");

    // Again: what the visitor types while it listens stays; Enter sends what is in the box, and words the browser
    // hands over after that go nowhere.
    await mic.click();
    await hear(page, "il sabato", true);
    await expect(input).toHaveValue("orari dell'anagrafe il sabato");
    await input.press("End");
    await page.keyboard.type(" mattina");
    await expect(input).toHaveValue("orari dell'anagrafe il sabato mattina");
    await input.press("Enter");
    await expect(panel.locator(".ga-msg-user").last()).toContainText("orari dell'anagrafe il sabato mattina");
    await expect(bar).toBeHidden();
    expect(await page.evaluate(() => window.__speech.calls)).toContain("abort");
    await hear(page, "parole dopo l'invio", true);
    await expect(input).toHaveValue("");

    // Esc takes the dictated words away and keeps the chat open.
    await expect(panel.locator(".ga-msg-assistant .ga-actions").last()).toBeVisible({ timeout: 45_000 });
    await mic.click();
    await hear(page, "da buttare", false);
    await expect(input).toHaveValue("da buttare");
    await page.keyboard.press("Escape");
    await expect(input).toHaveValue("");
    await expect(bar).toBeHidden();
    await expect(panel).toHaveClass(/ga-open/);
  } finally {
    await w.remove();
  }
});

/** EXIF with a GPS position (45°41'24" N) and orientation 1, little-endian, as a phone writes it. */
function gpsExif() {
  const t = Buffer.alloc(92);
  t.write("II", 0, "latin1");
  t.writeUInt16LE(42, 2);
  t.writeUInt32LE(8, 4);
  t.writeUInt16LE(2, 8);
  // Orientation 1, then the GPS directory at 38.
  t.writeUInt16LE(0x0112, 10);
  t.writeUInt16LE(3, 12);
  t.writeUInt32LE(1, 14);
  t.writeUInt16LE(1, 18);
  t.writeUInt16LE(0x8825, 22);
  t.writeUInt16LE(4, 24);
  t.writeUInt32LE(1, 26);
  t.writeUInt32LE(38, 30);
  t.writeUInt32LE(0, 34);
  t.writeUInt16LE(2, 38);
  // GPSLatitudeRef "N", GPSLatitude 45/1 41/1 2400/100 at 68.
  t.writeUInt16LE(1, 40);
  t.writeUInt16LE(2, 42);
  t.writeUInt32LE(2, 44);
  t.write("N\0", 48, "latin1");
  t.writeUInt16LE(2, 52);
  t.writeUInt16LE(5, 54);
  t.writeUInt32LE(3, 56);
  t.writeUInt32LE(68, 60);
  t.writeUInt32LE(0, 64);
  [45, 1, 41, 1, 2400, 100].forEach((v, i) => t.writeUInt32LE(v, 68 + i * 4));
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), t]);
  return Buffer.concat([Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff]), body]);
}
const LATITUDE = Buffer.from([45, 0, 0, 0, 1, 0, 0, 0, 41, 0, 0, 0, 1, 0, 0, 0, 0x60, 0x09, 0, 0, 100, 0, 0, 0]);

test("files go to the person who took over; a photo is stored without its location; the team sees it in the Inbox", async ({ page, request }) => {
  test.setTimeout(90_000);
  const w = await handoffWidget(request);
  try {
    // Files to a person are a switch of their own (1.0.50), off until a widget turns it on.
    await w.admin("PATCH", `/widgets/${w.widget.id}`, { features: { attachments: true, attachmentsToPerson: true } });
    const { panel, person } = await openChat(page, w.widget.id);
    // The built-in answers read neither pictures nor files: no "+" while the assistant answers.
    const attach = panel.locator(".ga-attach");
    await expect(attach).toBeHidden();
    await person.click();
    await panel.getByRole("button", { name: "Sì, parla con un operatore" }).click();
    await expect(panel.locator(".ga-wait")).toBeVisible();
    const id = await w.conversation(page);
    await w.admin("POST", `/conversations/${id}/assign`, { displayName: "Maria Rossi" });
    await expect(panel.locator(".ga-system").last()).toHaveText("Ti risponde Maria Rossi");
    await expect(attach).toBeVisible();

    // A photo as a phone takes it: a real JPEG, with its GPS position in EXIF.
    const plain = Buffer.from(
      await page.evaluate(async () => {
        const c = document.createElement("canvas");
        c.width = 40;
        c.height = 30;
        const g = c.getContext("2d");
        g.fillStyle = "#c33";
        g.fillRect(0, 0, 40, 30);
        g.fillStyle = "#36c";
        g.fillRect(0, 0, 20, 30);
        const b = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
        return [...new Uint8Array(await b.arrayBuffer())];
      }),
    );
    const photo = Buffer.concat([plain.subarray(0, 2), gpsExif(), plain.subarray(2)]);
    expect(photo.includes(LATITUDE)).toBe(true);
    await panel.locator("input[type=file]").setInputFiles({ name: "contatore.jpg", mimeType: "image/jpeg", buffer: photo });
    await expect(panel.locator(".ga-tray-item")).toHaveCount(1);
    await expect(panel.locator(".ga-tray-busy")).toHaveCount(0);
    await expect(panel.locator(".ga-tray-error")).toHaveCount(0);
    const input = panel.getByRole("textbox");
    await input.fill("Ecco la foto del contatore");
    await input.press("Enter");
    await expect(panel.locator(".ga-msg-user").last()).toContainText("Ecco la foto del contatore");
    await expect(panel.locator(".ga-tray-item")).toHaveCount(0);

    // Stored once, with the message to the person, without the location; the picture is the same.
    let sent;
    await expect
      .poll(async () => {
        sent = (await w.admin("GET", `/conversations/${id}/messages`)).items.find((m) => m.content === "Ecco la foto del contatore");
        return sent?.attachments?.length ?? 0;
      })
      .toBe(1);
    const res = await request.get(`/v1/admin/conversations/${id}/attachments/${sent.attachments[0].id}`, { headers: { authorization: `Bearer ${seed().adminKey}` } });
    expect(res.status()).toBe(200);
    const stored = await res.body();
    expect(stored.includes(LATITUDE)).toBe(false);
    expect(stored.includes(Buffer.from("Exif\0\0", "latin1"))).toBe(false);
    expect(stored.length).toBe(plain.length);
    expect(await page.evaluate(async (b) => {
      const bmp = await createImageBitmap(new Blob([new Uint8Array(b)], { type: "image/jpeg" }));
      return [bmp.width, bmp.height];
    }, [...stored])).toEqual([40, 30]);

    // The visitor opens it inside the chat; Esc closes it and the focus goes back to it.
    const thumb = panel.locator(".ga-msg-user button.ga-image").last();
    await expect(thumb).toBeEnabled();
    await thumb.click();
    // Named by the picture's file name.
    const viewer = panel.getByRole("dialog", { name: "contatore.jpg" });
    await expect(viewer).toBeVisible();
    await expect(viewer.getByRole("button", { name: "Chiudi l'immagine" })).toBeFocused();
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(thumb).toBeFocused();
    await expect(panel).toHaveClass(/ga-open/);

    // The team sees the picture with the message in the Inbox.
    await signIn(page);
    await openPage(page, "inbox");
    // Someone handles it: under Active.
    await page.getByRole("button", { name: "Active", exact: true }).click();
    await page.locator(".inbox-item", { hasText: "Ecco la foto del contatore" }).first().click();
    const pic = page.locator(".inbox-thread .thumbs img").first();
    await expect(pic).toBeVisible();
    await expect.poll(() => pic.evaluate((img) => img.naturalWidth)).toBe(40);
  } finally {
    await w.remove();
  }
});
