// Files dropped and pasted in the new console's Knowledge, as in the classic one (knowledge-drop.spec.js).
import { clearSignInLimits, expect, nextKeyField, seed, test } from "./helpers.js";
import { drag, onDisk, paste } from "./drop.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));
const DEMO = "Getting started (demo)";

async function openUpload(page) {
  await page.setViewportSize({ width: 1526, height: 780 });
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "en"));
  await page.goto("/console/knowledge");
  const field = await nextKeyField(page);
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(field).toBeHidden();
  await page.getByRole("button", { name: `More actions for ${DEMO}` }).click();
  await page.getByRole("menuitem", { name: "Upload files" }).click();
  const dialog = page.getByRole("dialog", { name: `Upload to ${DEMO}` });
  const chosen = dialog.getByRole("list", { name: "Files chosen" });
  return { dialog, input: dialog.getByLabel("Files", { exact: true }), names: chosen.locator("li > :first-child"), upload: dialog.getByRole("button", { name: "Upload" }) };
}

test("files dropped beside the window and pasted are chosen, checked and sent once; the next ones are a new choice", async ({ page }, testInfo) => {
  const { dialog, input, names, upload } = await openUpload(page);
  const address = page.url();
  await expect(input).toBeFocused();
  // Measured once it has finished opening.
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const box = await dialog.boundingBox();
  const drop = await drag(page, null, onDisk(testInfo, [{ name: "sheet-1.txt", text: `Run ${Date.now()}` }, { name: "sheet-2.txt" }, { name: "photo.heic" }]), { x: 20, y: 400 });
  await expect(dialog.getByText("Drop the files here")).toBeVisible();
  expect(await dialog.boundingBox(), "nothing moves while files are over the page").toEqual(box);
  await drop();
  await expect(names).toHaveText(["sheet-1.txt", "sheet-2.txt"]);
  await expect(dialog.getByText("Kind of file not accepted: photo.heic", { exact: true })).toBeVisible();
  expect(page.url()).toBe(address);
  await paste(page, [{ name: "hours.md" }]);
  await expect(names).toHaveText(["sheet-1.txt", "sheet-2.txt", "hours.md"]);
  await dialog.getByRole("button", { name: "Remove sheet-2.txt" }).click();
  await expect(dialog.getByRole("button", { name: "Remove hours.md" })).toBeFocused();
  await dialog.getByRole("button", { name: "Remove hours.md" }).click();
  await expect(names).toHaveText(["sheet-1.txt"]);
  expect(await input.evaluate((el) => [...el.files].map((f) => f.name))).toEqual(["sheet-1.txt"]);
  await upload.click();
  await expect(dialog.getByRole("list", { name: "Result" }).locator("li")).toHaveCount(1);
  await expect(names).toHaveCount(0);
  await (await drag(page, dialog, onDisk(testInfo, [{ name: "later.md" }])))();
  await expect(names).toHaveText(["later.md"]);
});

test("a file dropped with the window closed leaves the console where it is", async ({ page }, testInfo) => {
  const { dialog } = await openUpload(page);
  const address = page.url();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await (await drag(page, page.getByRole("heading", { level: 1 }), onDisk(testInfo, [{ name: "stray.txt" }])))();
  // Time for the browser to leave, if it did.
  await page.waitForTimeout(500);
  expect(page.url()).toBe(address);
});
