// @vitest-environment happy-dom
// A reply not seen yet in the tab's title (1.0.55).
import { beforeEach, describe, expect, it } from "vitest";
import { TitleNote } from "../src/tab-title.js";

beforeEach(() => {
  document.title = "Anagrafe - Comune";
});

describe("the tab's title for a reply not seen", () => {
  it("counts the replies before the page's title, and gives the page's title back once seen", () => {
    const note = new TitleNote(() => "Nuova risposta");
    note.add();
    expect(document.title).toBe("(1) Nuova risposta · Anagrafe - Comune");
    note.add();
    expect(document.title).toBe("(2) Nuova risposta · Anagrafe - Comune");
    note.clear();
    expect(document.title).toBe("Anagrafe - Comune");
    note.clear(); // nothing to give back
    expect(document.title).toBe("Anagrafe - Comune");
  });

  it("a page that sets its own title meanwhile keeps it", () => {
    const note = new TitleNote(() => "Nuova risposta");
    note.add();
    document.title = "Tributi - Comune"; // a single-page site moved on
    note.add();
    expect(document.title).toBe("(2) Nuova risposta · Tributi - Comune");
    document.title = "Contatti - Comune";
    note.clear();
    expect(document.title).toBe("Contatti - Comune");
  });

  it("a page with no title: the note alone", () => {
    document.title = "";
    const note = new TitleNote(() => "New reply");
    note.add();
    expect(document.title).toBe("(1) New reply");
    note.clear();
    expect(document.title).toBe("");
  });
});
