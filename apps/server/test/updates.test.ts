/**
 * The check for a newer version (1.0.55): what it asks, what it sends, how it reads the releases and the notes for
 * customers, and that it never fails loudly. No database.
 */
import { describe, expect, it } from "vitest";
import { availableUpdate, checkHolds, checkReleases, notesBetween, releaseVersion, updateCommand, type UpdateCheck } from "../src/updates/releases.js";
import { parseNotes } from "../src/help/guide.js";

const NOTES = `# Novità per i clienti

## 1.0.57

### Novità

- **Terza.** Più nuova.

## 1.0.56

### Prima di aggiornare

- **Copia dei dati.** Falla prima.

### Correzioni

- **Seconda.** Corretta.

## 1.0.55

### Novità

- **Già installata.** Non va mostrata.
`;

type Call = { url: string; init: RequestInit | undefined };
const fake = (answers: Record<string, () => Response>) => {
  const calls: Call[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const a = answers[String(url)];
    if (!a) throw new Error("unreachable");
    return a();
  }) as typeof fetch;
  return { f, calls };
};
const RELEASES = "https://releases.example.com/latest";
const NOTES_URL = "https://files.example.com/{tag}/novita.md";

describe("the check for a newer version", () => {
  it("reads a release's version as x.y.z only", () => {
    expect(releaseVersion("v1.0.56")).toBe("1.0.56");
    expect(releaseVersion("1.0.56")).toBe("1.0.56");
    expect(releaseVersion("v1.0.56-rc.1")).toBeNull();
    expect(releaseVersion("1.0")).toBeNull();
    expect(releaseVersion(56)).toBeNull();
  });

  it("asks with nothing but its version, and keeps the notes of every version in between", async () => {
    const { f, calls } = fake({
      [RELEASES]: () => Response.json({ tag_name: "v1.0.57", name: "1.0.57" }),
      "https://files.example.com/v1.0.57/novita.md": () => new Response(NOTES),
    });
    const c = await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.55", fetch: f, now: new Date("2026-12-22T03:00:00Z") });
    expect(c).toMatchObject({ checkedAt: "2026-12-22T03:00:00.000Z", latest: "1.0.57", from: "1.0.55" });
    expect(c.notes.map((v) => v.version)).toEqual(["1.0.57", "1.0.56"]);
    // What to do before updating is kept: this update is still to make.
    expect(c.notes[1]!.sections.map((s) => s.heading)).toEqual(["Prima di aggiornare", "Correzioni"]);
    expect(calls.map((x) => x.url)).toEqual([RELEASES, "https://files.example.com/v1.0.57/novita.md"]);
    for (const x of calls) {
      expect(Object.keys(x.init!.headers as Record<string, string>).sort()).toEqual(["accept", "user-agent"]);
      expect((x.init!.headers as Record<string, string>)["user-agent"]).toBe("m-ai-a/1.0.55");
      expect(x.init!.body).toBeUndefined();
      expect(x.init!.method).toBeUndefined();
    }
  });

  it("asks for no notes when nothing is newer, and accepts a plain { version }", async () => {
    const { f, calls } = fake({ [RELEASES]: () => Response.json({ version: "1.0.55" }) });
    const c = await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.55", fetch: f });
    expect(c).toMatchObject({ latest: "1.0.55", notes: [] });
    expect(calls).toHaveLength(1);
    expect(availableUpdate(c, "1.0.55")).toBeNull();
  });

  it("never throws: a failure is a check without a version, notes that cannot be read leave the version", async () => {
    const down = fake({});
    expect(await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.55", fetch: down.f })).toMatchObject({ latest: null, notes: [] });
    const refused = fake({ [RELEASES]: () => new Response("rate limited", { status: 403 }) });
    expect((await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.55", fetch: refused.f })).latest).toBeNull();
    const garbage = fake({ [RELEASES]: () => new Response("<html>") });
    expect((await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.55", fetch: garbage.f })).latest).toBeNull();
    const noNotes = fake({ [RELEASES]: () => Response.json({ tag_name: "v1.0.56" }), "https://files.example.com/v1.0.56/novita.md": () => new Response("x", { status: 404 }) });
    const c = await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.55", fetch: noNotes.f });
    expect(c).toMatchObject({ latest: "1.0.56", notes: [] });
    expect(availableUpdate(c, "1.0.55")).toEqual({ version: "1.0.56", notes: [] });
  });

  it("refuses an answer past its size limit instead of reading it all", async () => {
    const huge = fake({ [RELEASES]: () => new Response(new Uint8Array(5 * 1024 * 1024)) });
    expect((await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.55", fetch: huge.f })).latest).toBeNull();
  });

  it("offers a version only to the version that asked, and holds an answer for a day", () => {
    const c: UpdateCheck = { checkedAt: "2026-12-22T03:00:00.000Z", latest: "1.0.56", notes: [], from: "1.0.55" };
    expect(availableUpdate(c, "1.0.55")?.version).toBe("1.0.56");
    // After the update the old answer says nothing, and is asked again.
    expect(availableUpdate(c, "1.0.56")).toBeNull();
    expect(checkHolds(c, "1.0.56", new Date("2026-12-22T04:00:00Z"))).toBe(false);
    expect(checkHolds(c, "1.0.55", new Date("2026-12-23T02:59:00Z"))).toBe(true);
    expect(checkHolds(c, "1.0.55", new Date("2026-12-23T03:00:00Z"))).toBe(false);
    // A clock set back does not keep an answer for ever.
    expect(checkHolds(c, "1.0.55", new Date("2026-12-21T03:00:00Z"))).toBe(false);
    expect(availableUpdate(null, "1.0.55")).toBeNull();
  });

  it("keeps the notes after the running version, up to the newest", () => {
    expect(notesBetween(parseNotes(NOTES), "1.0.55", "1.0.56").map((v) => v.version)).toEqual(["1.0.56"]);
    expect(notesBetween(parseNotes(NOTES), "1.0.57", "1.0.57")).toEqual([]);
    // Without `before`, the notice of the version installed leaves «Prima di aggiornare» out, as before.
    expect(parseNotes(NOTES).find((v) => v.version === "1.0.56")!.sections.map((s) => s.heading)).toEqual(["Correzioni"]);
  });

  it("shows the installation's own command with the new version, quotes off", () => {
    expect(updateCommand("'sudo /opt/m-ai-a/upgrade.sh {version}'", "1.0.56")).toBe("sudo /opt/m-ai-a/upgrade.sh 1.0.56");
    expect(updateCommand('"bash aggiorna.sh"', "1.0.56")).toBe("bash aggiorna.sh");
    expect(updateCommand(undefined, "1.0.56")).toBeNull();
    expect(updateCommand("''", "1.0.56")).toBeNull();
  });
});
