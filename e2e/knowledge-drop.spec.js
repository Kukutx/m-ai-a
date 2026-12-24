// Files dropped and pasted in the classic console's Knowledge: taken anywhere while the upload window is open, with the
// button's checks, listed with their «Remove», sent once; elsewhere a dropped file does not take the console's place.
import { expect, openPage, seed, signIn, test } from "./helpers.js";
import { drag, onDisk, paste } from "./drop.js";

const api = async (request, method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, data });
  expect(res.ok(), `${method} ${path}: ${res.status()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};
const shown = (page) => page.locator("section.page:not(.pending)");

/** The upload window of a source of its own, in a window `width` wide; `go` runs the test and removes the source. */
async function withUpload(page, request, go, width = 1526) {
  const source = await api(request, "POST", "/sources", { name: `Sheets ${Date.now().toString(36)}`, type: "manual" });
  try {
    await page.setViewportSize({ width, height: 780 });
    await signIn(page);
    await openPage(page, "knowledge");
    await shown(page).locator("tr", { hasText: source.name }).getByRole("button", { name: "Upload files", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: `Upload to ${source.name}` });
    await go({
      source,
      dialog,
      input: dialog.locator('input[type="file"]'),
      names: dialog.getByRole("list", { name: "Files chosen" }).locator(".file-name"),
      upload: dialog.getByRole("button", { name: "Upload", exact: true }),
    });
  } finally {
    await api(request, "DELETE", `/sources/${source.id}`);
  }
}

test("ten files dropped beside the field are chosen, sent once and read; the next ones are a new choice", async ({ page, request }, testInfo) => {
  await withUpload(page, request, async ({ source, dialog, names, upload }) => {
    const address = page.url();
    const box = await dialog.boundingBox();
    const ten = onDisk(testInfo, Array.from({ length: 10 }, (_, i) => ({ name: `sheet-${i + 1}.txt`, text: `The office of sheet ${i + 1} opens at nine.` })));
    // Beside the window, where the browser opened the first file in place of the console.
    const drop = await drag(page, null, ten, { x: 20, y: 400 });
    await expect(dialog).toHaveClass(/drop-on/);
    expect(await dialog.boundingBox(), "nothing moves while files are over the page").toEqual(box);
    await drop();
    await expect(dialog).not.toHaveClass(/drop-on/);
    await expect(names).toHaveCount(10);
    expect(page.url()).toBe(address);
    await upload.click();
    await expect(dialog.locator(".notice")).toHaveText("10 files read.");
    await expect(names).toHaveCount(0);
    expect((await api(request, "GET", `/sources/${source.id}`)).documentCount).toBe(10);
    await (await drag(page, dialog, onDisk(testInfo, [{ name: "later.md" }])))();
    await expect(names).toHaveText(["later.md"]);
  });
});

test("dropped on the field, dropped again and pasted, files add up; one is taken away; what is not accepted is said", async ({ page, request }, testInfo) => {
  await withUpload(page, request, async ({ dialog, input, names, upload }) => {
    await (await drag(page, input, onDisk(testInfo, [{ name: "rules.pdf" }, { name: "photo.heic" }])))();
    await expect(names).toHaveText(["rules.pdf"]);
    await expect(dialog.getByText("Kind of file not accepted: photo.heic")).toBeVisible();
    await (await drag(page, dialog, onDisk(testInfo, [{ name: "fees.txt" }, { name: "forms", folder: true }])))();
    await expect(names).toHaveText(["rules.pdf", "fees.txt"]);
    await expect(dialog.getByText("A folder cannot be added: open it and drag its files.")).toBeVisible();
    await paste(page, [{ name: "hours.md" }, { name: "fees.txt", text: "newer" }]);
    await expect(names).toHaveText(["rules.pdf", "fees.txt", "hours.md"]);
    await expect(dialog.getByText("A folder cannot")).toBeHidden();
    // The field holds the same files: what checks and sends them is the button's.
    expect(await input.evaluate((el) => [...el.files].map((f) => `${f.name} ${f.size}`))).toEqual(["rules.pdf 17", "fees.txt 5", "hours.md 1"]);
    await dialog.getByRole("button", { name: "Remove hours.md" }).click();
    await expect(dialog.getByRole("button", { name: "Remove fees.txt" })).toBeFocused();
    await dialog.getByRole("button", { name: "Remove rules.pdf" }).click();
    await dialog.getByRole("button", { name: "Remove fees.txt" }).click();
    await expect(names).toHaveCount(0);
    await expect(input).toBeFocused();
    await upload.click();
    await expect(dialog.locator("[data-field-error]")).toHaveText("Choose one or more files.");
  });
});

test("too many files dropped are said as with the button, and leave with «Remove»", async ({ page, request }, testInfo) => {
  await withUpload(page, request, async ({ dialog, names }) => {
    await (await drag(page, dialog, onDisk(testInfo, Array.from({ length: 26 }, (_, i) => ({ name: `sheet-${i + 1}.txt` })))))();
    const said = dialog.locator("[data-field-error]");
    await expect(said).toHaveText("At most 25 files at a time: 26 are chosen.");
    await expect(names).toHaveCount(26);
    await dialog.getByRole("button", { name: "Remove sheet-3.txt" }).click();
    await expect(said).toHaveCount(0);
    await expect(names).toHaveCount(25);
  });
});

test("a file dropped where the console takes none, also with the window closed, leaves the console where it is", async ({ page, request }, testInfo) => {
  const [path] = onDisk(testInfo, [{ name: "stray.txt" }]);
  await withUpload(page, request, async ({ dialog }) => {
    const address = page.url();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await (await drag(page, page.locator("#page-title").last(), [path]))();
    // Time for the browser to leave, if it did.
    await page.waitForTimeout(500);
    expect(page.url()).toBe(address);
    await expect(page.locator(".file-list")).toHaveCount(0);
  });
});

test("while the files are read a drop changes nothing", async ({ page, request }, testInfo) => {
  await withUpload(page, request, async ({ source, dialog, names, input, upload }) => {
    let release;
    await page.route(`**/v1/admin/sources/${source.id}/files`, async (route) => {
      await new Promise((resolve) => (release = resolve));
      await route.continue();
    });
    await input.setInputFiles([{ name: "one.txt", mimeType: "text/plain", buffer: Buffer.from("One") }]);
    await expect(names).toHaveText(["one.txt"]);
    await upload.click();
    await expect(dialog).toContainText("Reading 1 file…");
    await (await drag(page, dialog, onDisk(testInfo, [{ name: "two.txt" }])))();
    await page.waitForTimeout(300);
    await expect(names).toHaveText(["one.txt"]);
    await expect.poll(() => !!release).toBe(true);
    release();
    await expect(dialog.locator(".notice")).toHaveText("1 file read.");
  });
});
