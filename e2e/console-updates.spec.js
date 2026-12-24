// Updates of the installation (1.0.55): the Overview tells owners and admins that a newer version is published, with
// what changes and the command that updates this installation; other roles see nothing. The server's answer is given
// here (the test server asks no public releases: UPDATE_CHECK=false).
import { expect, expectAccessible, openPage, signInAs, test } from "./helpers.js";

const NEXT = {
  version: "1.0.55",
  checking: true,
  checkedAt: "2026-12-22T03:00:00.000Z",
  shared: false,
  available: {
    version: "1.0.56",
    command: "sudo /opt/m-ai-a/upgrade.sh 1.0.56",
    notes: [
      {
        version: "1.0.56",
        sections: [
          { heading: "Prima di aggiornare", items: ["**Copia dei dati.** Falla prima di aggiornare."] },
          { heading: "Novità", items: ["**Aggiornamento di notte.** Facoltativo, spento all'inizio."] },
        ],
      },
    ],
  },
};

test("the Overview shows a newer version with what changes and the installation's command", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/v1/admin/settings/updates", (route) => route.fulfill({ json: NEXT }));
  await signInAs(page, "admin", { lang: "it" });
  const card = page.locator(".update-card");
  await expect(card.locator("h2")).toHaveText("È disponibile la versione 1.0.56");
  await expect(card).toContainText("Questa installazione ha la versione 1.0.55.");
  await expect(card.locator("pre code")).toHaveText("sudo /opt/m-ai-a/upgrade.sh 1.0.56");
  await expect(card.getByRole("button", { name: "Copia" })).toBeVisible();
  await expectAccessible(page, { include: ".update-card" });
  await card.getByRole("button", { name: "Che cosa cambia" }).click();
  const dlg = page.locator("dialog.notes-dialog");
  await expect(dlg.locator("h2")).toHaveText("Novità della versione 1.0.56");
  await expect(dlg.locator("h4").first()).toHaveText("Prima di aggiornare");
});

test("without a command the card says who updates the server, and the real server answers with the check off", async ({ page }) => {
  await page.route("**/v1/admin/settings/updates", (route) => route.fulfill({ json: { ...NEXT, available: { ...NEXT.available, command: null, notes: [] } } }));
  await signInAs(page, "admin", { lang: "it" });
  const card = page.locator(".update-card");
  await expect(card).toContainText("Chi gestisce il server lo aggiorna come indica la guida di questa installazione.");
  await expect(card.locator("pre")).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Che cosa cambia" })).toHaveCount(0);
  // No notes could be read: read them first, where the release has them.
  await expect(card).toContainText("Prima di aggiornare, leggi le note della versione 1.0.56.");
  await page.unroute("**/v1/admin/settings/updates");
  const real = await page.evaluate(async () => {
    const r = await fetch("/v1/admin/settings/updates", { headers: { authorization: `Bearer ${sessionStorage.getItem("m-ai-a-admin-key")}` } });
    return { status: r.status, body: await r.json() };
  });
  expect(real.status).toBe(200);
  expect(real.body).toMatchObject({ checking: false, available: null });
});

test("roles that do not manage settings are not told, nor asked", async ({ page }) => {
  let asked = 0;
  await page.route("**/v1/admin/settings/updates", (route) => {
    asked++;
    return route.fulfill({ json: NEXT });
  });
  await signInAs(page, "editor", { lang: "it" });
  await expect(page.locator("section.page:not(.pending) #page-title")).toHaveText("Panoramica");
  await expect(page.locator(".update-card")).toHaveCount(0);
  expect(asked).toBe(0);
});

test.describe("on a phone with large text", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  test("the card and its command stay inside the screen", async ({ page, context }) => {
    await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await page.route("**/v1/admin/settings/updates", (route) => route.fulfill({ json: NEXT }));
    await signInAs(page, "admin", { lang: "it" });
    const card = page.locator(".update-card");
    await expect(card).toBeVisible();
    const box = await card.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const copy = card.getByRole("button", { name: "Copia" });
    expect((await copy.boundingBox()).height).toBeGreaterThanOrEqual(44);
  });
});

test("Settings, Updates: the nightly update is off, says what it needs, and keeps the window and time zone saved", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInAs(page, "admin", { lang: "it" });
  await openPage(page, "settings");
  const card = page.locator("section.set-updates");
  await expect(card.locator("h2")).toHaveText("Aggiornamenti");
  // The test server does not look for newer versions: the card says how to turn it on.
  await expect(card).toContainText("Questo server non cerca versioni nuove.");
  await expect(card).toContainText("UPDATE_CHECK=true");
  const night = card.getByRole("checkbox", { name: "Aggiorna automaticamente di notte" });
  await expect(night).not.toBeChecked();
  const needsCheck = card.locator(".notice.warn", { hasText: "L'aggiornamento notturno ha bisogno del controllo" });
  await expect(needsCheck).toBeHidden();
  await night.check();
  await expect(needsCheck).toBeVisible();
  await card.locator("select[name=nightFrom]").selectOption("01:00");
  await card.locator("select[name=nightTo]").selectOption("04:30");
  await card.locator("select[name=nightTimeZone]").selectOption("Europe/Rome");
  await expectAccessible(page, { include: "section.set-updates" });
  await card.getByRole("button", { name: "Salva" }).click();
  await expect(card.getByRole("status").filter({ hasText: /^Salvato alle / })).toBeVisible();
  // No update script has asked this test server: nothing would be updated, and the card says so.
  await expect(card).toContainText("L'aggiornamento automatico non è ancora attivo sul server");
  await page.reload();
  await expect(card.getByRole("checkbox", { name: "Aggiorna automaticamente di notte" })).toBeChecked();
  await expect(card.locator("select[name=nightFrom]")).toHaveValue("01:00");
  await expect(card.locator("select[name=nightTo]")).toHaveValue("04:30");
  await expect(card.locator("select[name=nightTimeZone]")).toHaveValue("Europe/Rome");
  // Back off: the setting is the installation's, shared by the other specs.
  await card.getByRole("checkbox", { name: "Aggiorna automaticamente di notte" }).uncheck();
  await card.getByRole("button", { name: "Salva" }).click();
  await expect(card.getByRole("status").filter({ hasText: /^Salvato alle / })).toBeVisible();
});

for (const [what, size, lang, says] of [
  ["wide", { width: 1440, height: 900 }, "it", [/^La versione 1\.0\.57 è uscita da poco: il server la installa di notte a partire dal .*2027.*\. Se prima ne esce una più nuova, l'attesa ricomincia\.$/, /^La versione 1\.0\.57 è uscita, ma non si sa quando/]],
  ["on a phone", { width: 390, height: 844 }, "en", [/^Version 1\.0\.57 came out a short time ago: the server installs it at night from .*2027.* on\. If a newer one/, /^Version 1\.0\.57 is out, but when it came out is not known/]],
]) {
  test(`Settings, Updates: which version waits, and until when, ${what}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const until = "2027-03-05T10:00:00.000Z";
    const night = { enabled: true, allowed: true, editable: true, from: "02:00", to: "05:00", timeZone: "Europe/Rome", lastRun: null, hostAskedAt: new Date().toISOString(), waiting: { version: "1.0.57", until } };
    let answer = { version: "1.0.56", checking: true, checkedAt: until, shared: false, available: null, night };
    await page.route("**/v1/admin/settings/updates", (route) => route.fulfill({ json: answer }));
    await signInAs(page, "admin", { lang });
    await openPage(page, "settings");
    // On a phone the pages are behind the menu's button: narrowed once there.
    await page.setViewportSize(size);
    const card = page.locator("section.set-updates");
    const line = card.locator("[data-waits]");
    await expect(line).toHaveText(says[0]);
    await expectAccessible(page, { include: "section.set-updates" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    if (process.env.SHOTS) await card.screenshot({ path: `${process.env.SHOTS}/waits-${lang}.png` });
    // What the save answers takes its place.
    answer = { ...answer, night: { ...night, waiting: { version: "1.0.57", until: null } } };
    await card.locator("select[name=nightTo]").selectOption("04:30");
    await card.locator("button[type=submit]").click();
    await expect(line).toHaveText(says[1]);
    // No update script asks: nothing is installed, and only that is said.
    answer = { ...answer, night: { ...night, hostAskedAt: null } };
    await card.locator("select[name=nightTo]").selectOption("05:00");
    await card.locator("button[type=submit]").click();
    await expect(card.locator(".notice.warn:visible")).toBeVisible();
    await expect(line).toBeHidden();
  });
}
