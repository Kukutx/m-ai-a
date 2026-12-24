// Files from outside the browser, for the specs of dropping and pasting them: a real drag (the browser opens the file by
// itself when the page does not take it), and a paste.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** `files` ({ name, text }) in the test's own folder, or a folder with `folder: true`: their paths. */
export function onDisk(testInfo, files) {
  return files.map(({ name, text = `Text of ${name}`, folder }) => {
    const path = testInfo.outputPath(name);
    mkdirSync(folder ? path : join(path, ".."), { recursive: true });
    if (!folder) writeFileSync(path, text);
    return path;
  });
}

/** Drags `paths` over `target` (at its middle, or `at` a point of the window); the answer drops them there. */
export async function drag(page, target, paths, at = null) {
  const box = at ? null : await target.boundingBox();
  const { x, y } = at ?? { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  const send = (type) => cdp.send("Input.dispatchDragEvent", { type, x, y, data: { items: [], files: paths, dragOperationsMask: 1 } });
  await send("dragEnter");
  await send("dragOver");
  return () => send("drop");
}

/** Pastes `files` ({ name, type, text }) where the focus is. */
export const paste = (page, files) =>
  page.evaluate((files) => {
    const data = new DataTransfer();
    for (const f of files) data.items.add(new File([f.text ?? "x"], f.name, { type: f.type ?? "text/plain" }));
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, files);
