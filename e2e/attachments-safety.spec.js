import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { allowConsoleError, expect, seed, test } from "./helpers.js";
import { handoffWidget, openChat } from "./handoff-widget.js";

// A visitor's files as the person handling the chat gets them: a Word file that carries macros is refused in the chat,
// saying why and what to send instead; a file whose name Windows refuses («Verbale 10:30.pdf») keeps its name to read and
// is saved under one every system takes. With S8_SHOTS=<folder>, the refusal is also pictured at the owner's screen, a
// laptop, a phone with larger text, and in dark mode.

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

/** A ZIP archive of deflated entries, as Word writes one. */
function zip(parts) {
  const local = [];
  const central = [];
  let at = 0;
  for (const [name, content] of parts) {
    const raw = Buffer.from(content);
    const data = deflateRawSync(raw);
    const n = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(8, 8);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(raw.length, 24);
    dir.writeUInt16LE(n.length, 28);
    dir.writeUInt32LE(at, 42);
    local.push(head, n, data);
    central.push(dir, n);
    at += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...local, cd, end]);
}

/** A Word document with a VBA project, as a .docm saved under .docx. */
const macroDocx = zip([
  [
    "[Content_Types].xml",
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/><Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>`,
  ],
  ["_rels/.rels", `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}officeDocument" Target="word/document.xml"/></Relationships>`],
  ["word/document.xml", `${XML}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Domanda</w:t></w:r></w:p></w:body></w:document>`],
  ["word/_rels/document.xml.rels", `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/></Relationships>`],
  ["word/vbaProject.bin", Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.alloc(504)])],
]);
const PDF = Buffer.from("%PDF-1.4\n% verbale\n%%EOF");

/** A visitor talking to Maria Rossi, with files to the person on: the chat's panel and its file input. */
async function withPerson(page, w) {
  const { panel, person } = await openChat(page, w.widget.id);
  await person.click();
  await panel.getByRole("button", { name: "Sì, parla con un operatore" }).click();
  await expect(panel.locator(".ga-wait")).toBeVisible();
  const id = await w.conversation(page);
  await w.admin("POST", `/conversations/${id}/assign`, { displayName: "Maria Rossi" });
  await expect(panel.locator(".ga-system").last()).toHaveText("Ti risponde Maria Rossi");
  return { panel, id, files: panel.locator("input[type=file]") };
}

test("a Word file with macros is refused saying why; a name Windows refuses stays to read and is saved safely", async ({ page, request }) => {
  test.setTimeout(90_000);
  const w = await handoffWidget(request);
  try {
    await w.admin("PATCH", `/widgets/${w.widget.id}`, { features: { attachments: true, attachmentsToPerson: true } });
    const { panel, id, files } = await withPerson(page, w);

    // The refusal says what the file holds and what to send instead, not that Word files are not taken.
    // The browser logs the refused upload's 400 itself.
    allowConsoleError(page, /status of 400 .*\/attachments\?name=domanda\.docx/);
    await files.setInputFiles({ name: "domanda.docx", mimeType: DOCX, buffer: macroDocx });
    const refusal = panel.locator(".ga-tray-error");
    await expect(refusal).toHaveText("domanda.docx: Questo file Word contiene macro o altre parti che possono avviare programmi, quindi non si può allegare. Salvalo in PDF e riprova.");
    await expect(refusal).toHaveAttribute("role", "alert");
    await panel.locator(".ga-tray-bad button").click();
    await expect(refusal).toHaveCount(0);

    // «Verbale 10:30.pdf»: sent, read under its own name, saved as «Verbale 10_30.pdf» (a colon is an NTFS stream).
    await files.setInputFiles({ name: "Verbale 10:30.pdf", mimeType: "application/pdf", buffer: PDF });
    await expect(panel.locator(".ga-tray-busy")).toHaveCount(0);
    await expect(panel.locator(".ga-tray-error")).toHaveCount(0);
    const input = panel.getByRole("textbox");
    await input.fill("Ecco il verbale");
    await input.press("Enter");
    await expect(panel.locator(".ga-msg-user").last()).toContainText("Ecco il verbale");
    let sent;
    await expect
      .poll(async () => {
        sent = (await w.admin("GET", `/conversations/${id}/messages`)).items.find((m) => m.content === "Ecco il verbale");
        return sent?.attachments?.map((a) => a.name) ?? [];
      })
      .toEqual(["Verbale 10:30.pdf"]);
    const res = await request.get(`/v1/admin/conversations/${id}/attachments/${sent.attachments[0].id}`, { headers: { authorization: `Bearer ${seed().adminKey}` } });
    expect(res.status()).toBe(200);
    expect(res.headers()["content-disposition"]).toBe(`attachment; filename="Verbale 10_30.pdf"; filename*=UTF-8''Verbale%2010_30.pdf`);
  } finally {
    await w.remove();
  }
});

test("pictures of the refusal at the owner's sizes", async ({ browser, request }) => {
  test.skip(!process.env.S8_SHOTS, "only with S8_SHOTS=<folder>");
  test.setTimeout(180_000);
  const dir = process.env.S8_SHOTS;
  mkdirSync(dir, { recursive: true });
  const w = await handoffWidget(request);
  try {
    await w.admin("PATCH", `/widgets/${w.widget.id}`, { features: { attachments: true, attachmentsToPerson: true } });
    const sizes = [
      ["owner", { viewport: { width: 2553, height: 1382 }, deviceScaleFactor: 1.5 }],
      ["laptop", { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 }],
      ["phone", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, 20],
      ["laptop-dark", { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, colorScheme: "dark" }],
    ];
    for (const [label, options, fontSize] of sizes) {
      const context = await browser.newContext({ ...options, baseURL: `http://localhost:${process.env.E2E_PORT ?? 8788}`, locale: "it-IT" });
      const page = await context.newPage();
      // Text at 125 %: the browser's own text size, 20 px instead of 16.
      if (fontSize) await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: fontSize, fixed: 16 } });
      const { panel, files } = await withPerson(page, w);
      await files.setInputFiles({ name: "domanda.docx", mimeType: DOCX, buffer: macroDocx });
      await expect(panel.locator(".ga-tray-error")).toBeVisible();
      await panel.locator(".ga-tray-error").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(dir, `rifiuto-word-${label}.png`) });
      await context.close();
    }
  } finally {
    await w.remove();
  }
});
