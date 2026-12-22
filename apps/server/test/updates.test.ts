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
      [RELEASES]: () => Response.json({ tag_name: "v1.0.57", name: "1.0.57", published_at: "2026-12-20T09:15:00Z" }),
      "https://files.example.com/v1.0.57/novita.md": () => new Response(NOTES),
    });
    const c = await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.55", fetch: f, now: new Date("2026-12-22T03:00:00Z") });
    // When it was published: the nightly update waits some days after it.
    expect(c).toMatchObject({ checkedAt: "2026-12-22T03:00:00.000Z", latest: "1.0.57", from: "1.0.55", publishedAt: "2026-12-20T09:15:00.000Z" });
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
    expect(c).toMatchObject({ latest: "1.0.56", notes: [], notesFailed: true });
    // The card then says to read the notes first, where the release has them.
    expect(availableUpdate(c, "1.0.55")).toEqual({ version: "1.0.56", notes: [], notesMissing: true, releaseUrl: null });
  });

  it("refuses an answer past its size limit instead of reading it all", async () => {
    // A valid release, only too long: without the limit it would be read.
    const huge = fake({ [RELEASES]: () => new Response(JSON.stringify({ tag_name: "v1.0.56", pad: "x".repeat(5 * 1024 * 1024) })) });
    expect((await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.55", fetch: huge.f })).latest).toBeNull();
    const fits = fake({ [RELEASES]: () => new Response(JSON.stringify({ tag_name: "v1.0.55", pad: "x".repeat(1024 * 1024) })) });
    expect((await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.55", fetch: fits.f })).latest).toBe("1.0.55");
  });

  it("follows one redirect to https only, never to a private address or a second time", async () => {
    const moved = (to: string) => () => new Response(null, { status: 301, headers: { location: to } });
    const latest = async (answers: Record<string, () => Response>) => (await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.56", fetch: fake(answers).f })).latest;
    const NEW = "https://releases.example.org/latest";
    expect(await latest({ [RELEASES]: moved(NEW), [NEW]: () => Response.json({ tag_name: "v1.0.56" }) })).toBe("1.0.56");
    expect(await latest({ [RELEASES]: moved("http://releases.example.org/latest"), "http://releases.example.org/latest": () => Response.json({ tag_name: "v1.0.56" }) })).toBeNull();
    expect(await latest({ [RELEASES]: moved("https://10.0.0.5/latest"), "https://10.0.0.5/latest": () => Response.json({ tag_name: "v1.0.56" }) })).toBeNull();
    const THIRD = "https://releases.example.net/latest";
    expect(await latest({ [RELEASES]: moved(NEW), [NEW]: moved(THIRD), [THIRD]: () => Response.json({ tag_name: "v1.0.56" }) })).toBeNull();
    // Asked without following by itself.
    const { f, calls } = fake({ [RELEASES]: () => Response.json({ tag_name: "v1.0.56" }) });
    await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.56", fetch: f });
    expect(calls[0]!.init!.redirect).toBe("manual");
  });

  it("offers no older version, and nothing for a crafted tag, whose text never reaches an address or a command", async () => {
    const c: UpdateCheck = { checkedAt: "2026-12-22T03:00:00.000Z", latest: "1.0.54", notes: [], from: "1.0.55" };
    expect(availableUpdate(c, "1.0.55")).toBeNull();
    for (const tag of ["v1.0.56; rm -rf /", "v1.0.56 && reboot", "`id`", "<img src=x onerror=alert(1)>", "v１.0.56"]) {
      const crafted = fake({ [RELEASES]: () => Response.json({ tag_name: tag }) });
      const r = await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.55", fetch: crafted.f });
      expect(r.latest).toBeNull();
      expect(availableUpdate(r, "1.0.55")).toBeNull();
      expect(crafted.calls).toHaveLength(1);
    }
    // A tag that is no version beside a valid `version`: the notes are asked at the version's own tag.
    const odd = fake({ [RELEASES]: () => Response.json({ tag_name: "..", version: "1.0.56" }), "https://files.example.com/v1.0.56/novita.md": () => new Response(NOTES) });
    const r = await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.55", fetch: odd.f });
    expect(r.latest).toBe("1.0.56");
    expect(odd.calls.map((x) => x.url)).toEqual([RELEASES, "https://files.example.com/v1.0.56/novita.md"]);
  });

  it("keeps the release's page only as an https address", async () => {
    const page = async (html_url: unknown) => {
      const { f } = fake({ [RELEASES]: () => Response.json({ tag_name: "v1.0.56", html_url }), "https://files.example.com/v1.0.56/novita.md": () => new Response("", { status: 404 }) });
      return availableUpdate(await checkReleases({ url: RELEASES, notesUrl: NOTES_URL, version: "1.0.55", fetch: f }), "1.0.55")!.releaseUrl;
    };
    expect(await page("https://github.com/owner/repo/releases/tag/v1.0.56")).toBe("https://github.com/owner/repo/releases/tag/v1.0.56");
    expect(await page("javascript:alert(1)")).toBeNull();
    expect(await page("http://example.com/")).toBeNull();
    expect(await page(42)).toBeNull();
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

  it("keeps every «Prima di aggiornare» of a long jump, and caps what it keeps", () => {
    const versions = Array.from({ length: 14 }, (_, i) => 41 + i).reverse();
    const long = versions
      .map((n) => `## 1.0.${n}\n\n${n === 41 ? "### Prima di aggiornare\n\n- **Passo.** Necessario.\n\n" : ""}### Novità\n\n- **Cosa ${n}.** Testo.\n`)
      .join("\n");
    const kept = notesBetween(parseNotes(long, { before: true }), "1.0.40", "1.0.54");
    // The ten newest whole; of older ones only what to do before updating.
    expect(kept.map((v) => v.version)).toEqual([...versions.slice(0, 10).map((n) => `1.0.${n}`), "1.0.41"]);
    expect(kept.at(-1)!.sections).toEqual([{ heading: "Prima di aggiornare", items: ["**Passo.** Necessario."] }]);
    // One point too long, too many points, too much in all.
    const big = parseNotes(`## 1.0.56\n\n### Prima di aggiornare\n\n- **Copia.** Prima.\n\n### Novità\n\n- ${"y".repeat(3_000_000)}\n${Array.from({ length: 60 }, (_, i) => `- Punto ${i}.`).join("\n")}\n`, { before: true });
    const capped = notesBetween(big, "1.0.55", "1.0.56");
    const news = capped[0]!.sections.find((x) => x.heading === "Novità")!;
    expect(news.items).toHaveLength(40);
    expect(news.items[0]!.length).toBe(2000);
    expect(Buffer.byteLength(JSON.stringify(capped))).toBeLessThan(100 * 1024);
    const many = parseNotes(
      Array.from({ length: 10 }, (_, i) => `## 1.0.${60 - i}\n\n### Prima di aggiornare\n\n- **Passo ${60 - i}.** Prima.\n\n### Novità\n\n${Array.from({ length: 40 }, () => `- ${"z".repeat(1900)}`).join("\n")}\n`).join("\n"),
      { before: true },
    );
    const total = notesBetween(many, "1.0.50", "1.0.60");
    expect(Buffer.byteLength(JSON.stringify(total))).toBeLessThanOrEqual(64 * 1024);
    // Past the total, the other sections go first: every version's «Prima di aggiornare» stays.
    expect(total.map((v) => v.version)).toHaveLength(10);
    expect(total.every((v) => v.sections.some((x) => x.heading === "Prima di aggiornare"))).toBe(true);
  });

  it("shows the installation's own command with the new version, quotes off", () => {
    expect(updateCommand("'sudo /opt/m-ai-a/upgrade.sh {version}'", "1.0.56")).toBe("sudo /opt/m-ai-a/upgrade.sh 1.0.56");
    expect(updateCommand('"bash aggiorna.sh"', "1.0.56")).toBe("bash aggiorna.sh");
    expect(updateCommand(undefined, "1.0.56")).toBeNull();
    expect(updateCommand("''", "1.0.56")).toBeNull();
  });
});
