// @vitest-environment happy-dom
/**
 * Files dropped or pasted in Knowledge (static/admin/lib/fileDrop.js): which ones are taken, and that a file dropped where
 * none is taken never makes the browser leave the page. With a real drag in a browser: e2e/knowledge-drop.spec.js.
 */
import { beforeAll, describe, expect, it } from "vitest";

let lib: any;
const ACCEPT = ".pdf,.docx,.md,.txt";
const file = (name: string, text = "x") => new File([text], name);

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  lib = await import("../static/admin/lib/fileDrop.js");
  lib.keepPage();
});

describe("which files are taken", () => {
  it("adds to those chosen before; one with the same name takes the earlier one's place", () => {
    const [a, b, a2] = [file("a.pdf"), file("b.txt"), file("a.pdf", "newer")];
    const { files, refused } = lib.joinFiles([a, b], [a2, file("c.md")], ACCEPT);
    expect(files.map((f: File) => f.name)).toEqual(["a.pdf", "b.txt", "c.md"]);
    expect(files[0]).toBe(a2);
    expect(refused).toEqual([]);
  });

  it("takes the kinds the button offers, whatever the case of the name, and names the others", () => {
    const { files, refused } = lib.joinFiles([], ["RULES.PDF", "photo.heic", "notes", "archive.pdf.zip", ".txt"].map((n) => file(n)), ACCEPT);
    expect(files.map((f: File) => f.name)).toEqual(["RULES.PDF", ".txt"]);
    expect(refused).toEqual(["photo.heic", "notes", "archive.pdf.zip"]);
  });
});

describe("a file dropped where none is taken", () => {
  /** Whether the browser would open it: nobody prevented it. */
  const opens = (el: Element, kind: string, types = ["Files"]) => {
    const e: any = new Event(kind, { bubbles: true, cancelable: true });
    e.dataTransfer = { types, dropEffect: "copy" };
    el.dispatchEvent(e);
    return { opens: !e.defaultPrevented, effect: e.dataTransfer.dropEffect };
  };

  it("stays out of the page, and the pointer promises nothing", () => {
    document.body.innerHTML = "<p>Page</p>";
    const p = document.querySelector("p")!;
    expect(opens(p, "dragover")).toEqual({ opens: false, effect: "none" });
    expect(opens(p, "drop").opens).toBe(false);
  });

  it("leaves to the browser a text dragged into a box, and a file dropped on a field for files", () => {
    document.body.innerHTML = '<textarea></textarea><input type="file"><input type="file" disabled>';
    const [free, off] = document.querySelectorAll("input");
    expect(opens(document.querySelector("textarea")!, "dragover", ["text/plain"]).opens).toBe(true);
    expect(opens(free!, "drop").opens).toBe(true);
    expect(opens(off!, "drop").opens).toBe(false);
  });
});
