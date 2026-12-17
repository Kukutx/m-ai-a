/**
 * Verified answers as files on the server (1.0.52): the CSV cell every export writes, the reading of an imported file
 * (encodings, separators, quotes, header words, places, formula apostrophes) as the classic console reads it, and the
 * two routes: export for every role that reads answers, import from a file for roles that write knowledge.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ANSWERS_FILE_MAX_BYTES, ANSWERS_FILE_ROWS_MAX, VERIFIED_ANSWER_MAX, VERIFIED_IMPORT_ROWS_MAX, VERIFIED_QUESTION_MAX } from "@m-ai-a/protocol";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { answerRows, answersFileDisposition, answersFileText, AnswersFileError, cellText, headerColumns, isHeader, parseDelimited, readAnswersFile, SKIPPED_KEPT, utf8WithStrayBytes } from "../src/knowledge/answersFile.js";
import { csvFile, csvText } from "../src/lib/csv.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const utf8 = (s: string) => new TextEncoder().encode(s);
const utf16le = (s: string) => {
  const out = new Uint8Array(2 + s.length * 2);
  out.set([0xff, 0xfe]);
  for (let i = 0; i < s.length; i++) new DataView(out.buffer).setUint16(2 + i * 2, s.charCodeAt(i), true);
  return out;
};
const utf16be = (s: string) => {
  const out = new Uint8Array(2 + s.length * 2);
  out.set([0xfe, 0xff]);
  for (let i = 0; i < s.length; i++) new DataView(out.buffer).setUint16(2 + i * 2, s.charCodeAt(i), false);
  return out;
};
const problem = (f: () => unknown) => {
  try {
    f();
  } catch (err) {
    return err instanceof AnswersFileError ? err.code : String(err);
  }
  return null;
};

describe("a CSV cell", () => {
  it("is quoted with its quotes doubled, and kept as text when it starts like a formula", () => {
    expect(csvText('Ufficio "Anagrafe", sede\ncentrale')).toBe('"Ufficio ""Anagrafe"", sede\ncentrale"');
    for (const start of ["=", "+", "-", "@", "\t", "\r"]) expect(csvText(`${start}SUM(A1)`)).toBe(`"'${start}SUM(A1)"`);
    expect(csvText('=HYPERLINK("https://example.com","x")')).toBe(`"'=HYPERLINK(""https://example.com"",""x"")"`);
    // Inside the text, the same characters are text.
    expect(csvText("1+1=2")).toBe('"1+1=2"');
    // An apostrophe before a formula sign gets one more (an import removes one); before anything else it stays alone.
    expect(csvText("'=A1")).toBe(`"''=A1"`);
    expect(csvText("'Ciao")).toBe(`"'Ciao"`);
    expect(csvFile([["question", "answer"], ["Q?", "A."]], "semicolon")).toBe('\uFEFF"question";"answer"\r\n"Q?";"A."\r\n');
  });
});

describe("a file of verified answers", () => {
  it("is read as UTF-8, UTF-16 by its byte order mark, else Windows-1252", () => {
    expect(answersFileText(utf8("\uFEFFdomanda;risposta\r\nCittà?;Sì\r\n"))).toBe("domanda;risposta\r\nCittà?;Sì\r\n");
    expect(answersFileText(utf16le("Città?\tSì\n"))).toBe("Città?\tSì\n");
    expect(answersFileText(utf16be("Città?\tSì\n"))).toBe("Città?\tSì\n");
    // "Città?;Sì €" as an older Excel saves it (Windows-1252), not valid UTF-8.
    expect(answersFileText(new Uint8Array([0x43, 0x69, 0x74, 0x74, 0xe0, 0x3f, 0x3b, 0x53, 0xec, 0x20, 0x80]))).toBe("Città?;Sì €");
    // UTF-8 by its byte order mark with one stray Windows-1252 apostrophe pasted in: the rest stays UTF-8, the header too.
    const stray = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8("question;answer\nDov"), 0x92, ...utf8("è?;Qui\n")]);
    expect(answersFileText(stray)).toBe("question;answer\nDov’è?;Qui\n");
    expect(readAnswersFile(stray).ok.map((r) => r.question)).toEqual(["Dov’è?"]);
    // A longer one: Italian letters saved as Windows-1252 among UTF-8 ones, an emoji and a euro sign.
    const CP: Record<string, number> = { à: 0xe0, è: 0xe8, ì: 0xec, ò: 0xf2, ù: 0xf9, "’": 0x92, "€": 0x80 };
    const cp = (t: string) => [...t].flatMap((c) => (CP[c] !== undefined ? [CP[c]!] : [...utf8(c)]));
    const rows = Array.from({ length: 300 }, (_, i) => [`Città ${i}: dov’è l’ufficio?`, `Sì, è aperto lunedì 😀 e costa 5 €; più tardi no.`]);
    const mixed = new Uint8Array([
      0xef, 0xbb, 0xbf,
      ...rows.flatMap(([q, a], i) => [...(i % 2 ? cp(q!) : utf8(q!)), 0x09, ...utf8(a!.slice(0, 10)), ...cp(a!.slice(10)), 0x0a]),
    ]);
    expect(answersFileText(mixed)).toBe(rows.map(([q, a]) => `${q}\t${a}\n`).join(""));
    expect(readAnswersFile(mixed).ok.map((r) => [r.question, r.answer])).toEqual(rows);
    // Valid UTF-8 comes out as the native decoder gives it, characters of four bytes too.
    const valid = "Perché 😀 costa 5 € — 常见问题 ✓\n".repeat(50);
    expect(utf8WithStrayBytes(utf8(valid))).toBe(valid);
    // An encoded surrogate and an overlong form are not UTF-8: each of their bytes is read as Windows-1252.
    expect(utf8WithStrayBytes(new Uint8Array([0x61, 0xed, 0xa0, 0x80, 0x62, 0xe0, 0x80, 0x80]))).toBe("a\u00ed\u00a0\u20acb\u00e0\u20ac\u20ac");
  });

  it("reads the worst 5 MB files in well under a second", () => {
    const MB5 = 5 * 1024 * 1024;
    const time = (bytes: Uint8Array) => {
      const t = performance.now();
      try {
        readAnswersFile(bytes);
      } catch (err) {
        if (!(err instanceof AnswersFileError)) throw err;
      }
      return performance.now() - t;
    };
    const fill = (head: number[], unit: number[]) => {
      const b = new Uint8Array(MB5);
      b.set(head);
      for (let i = head.length; i < MB5; i++) b[i] = unit[(i - head.length) % unit.length]!;
      return b;
    };
    const times = {
      // A byte order mark, then bytes that are not UTF-8 everywhere: a’a’a’ rows, and nothing but 0x92.
      bomStray: time(fill([0xef, 0xbb, 0xbf], [0x61, 0x92, 0x61, 0x92, 0x61, 0x92, 0x0a])),
      bomAllStray: time(fill([0xef, 0xbb, 0xbf], [0x92])),
      // No byte order mark and not UTF-8: Windows-1252, a short row per line.
      cp1252Rows: time(fill([], [0x51, 0x92, 0x3b, 0x41, 0x0a])),
      // Rows of one cell, all left out.
      oneCellRows: time(fill([], [0x78, 0x0a])),
      // A quotation mark never closed, then line ends.
      unclosed: time(fill([0x22], [0x0d, 0x0a])),
    };
    // Measured about 0.1-0.4 s each on a laptop; the bound leaves room for a busy test machine.
    for (const [file, ms] of Object.entries(times)) expect(ms, file).toBeLessThan(2000);
  });

  it("refuses an empty file, a spreadsheet and what is not text", () => {
    expect(problem(() => answersFileText(new Uint8Array()))).toBe("file_empty");
    expect(problem(() => answersFileText(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])))).toBe("file_spreadsheet");
    expect(problem(() => answersFileText(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1])))).toBe("file_spreadsheet");
    expect(problem(() => answersFileText(utf8("a,b\nc\u0000,d\n")))).toBe("file_binary");
    // More than 2% control characters in the first 20000 characters; one in a long text is a row's problem only.
    expect(problem(() => answersFileText(utf16le(`a,b\n${"\u0001".repeat(10)}${"x".repeat(100)}`)))).toBe("file_binary");
    expect(problem(() => answersFileText(utf8(`a,b\u0001\n${"x".repeat(100)}`)))).toBeNull();
  });

  it("takes the separator that gives a question and an answer on most of the first rows, outside quoted cells", () => {
    const sep = (text: string) => parseDelimited(text)[0]!.cells;
    expect(sep("q;a\n")).toEqual(["q", "a"]);
    expect(sep("q\ta\n")).toEqual(["q", "a"]);
    expect(sep("q|a\n")).toEqual(["q", "a"]);
    expect(sep('"a; b; c",d\n')).toEqual(["a; b; c", "d"]);
    expect(sep("one cell\n")).toEqual(["one cell"]);
    // Comma and semicolon both give two cells: the one whose first cell is a question, else the shorter first cell.
    expect(sep("Orari?,Lun-Ven 9-12; Sab 9-11\n")).toEqual(["Orari?", "Lun-Ven 9-12; Sab 9-11"]);
    expect(sep("Q?,A; B\n")).toEqual(["Q?", "A; B"]);
    expect(sep("Quali documenti servono, e dove?;All'anagrafe\n")).toEqual(["Quali documenti servono, e dove?", "All'anagrafe"]);
    expect(sep("Quali documenti servono, e dove？;All'anagrafe\n")).toEqual(["Quali documenti servono, e dove？", "All'anagrafe"]);
    expect(sep("Orari,Lun-Ven 9-12; Sab 9-11\n")).toEqual(["Orari", "Lun-Ven 9-12; Sab 9-11"]);
    // As Italian Excel saves it: ";" separates, and a first question with commas is not quoted.
    const { ok } = readAnswersFile(utf8("Quali documenti servono, e dove si portano, per la carta?;All'anagrafe, con foto\nOrari?;Dalle 9 alle 12\n"));
    expect(ok.map((r) => [r.question, r.answer])).toEqual([
      ["Quali documenti servono, e dove si portano, per la carta?", "All'anagrafe, con foto"],
      ["Orari?", "Dalle 9 alle 12"],
    ]);
  });

  it("reads the columns a first row names, and leaves out a row with a cell past them; without one, past the first two", () => {
    expect(headerColumns(["id", "domanda", "risposta"])).toEqual({ question: 1, answer: 2 });
    expect(headerColumns(["Answer", "Question"])).toEqual({ question: 1, answer: 0 });
    expect(headerColumns(["Domanda", "Testo"])).toEqual({ question: 0, answer: 1 });
    expect(readAnswersFile(utf8("id;domanda;risposta\n17;Orari?;Dalle 9 alle 12\n")).ok.map((r) => [r.question, r.answer])).toEqual([["Orari?", "Dalle 9 alle 12"]]);
    // No header: the id would be read as the question.
    const plain = readAnswersFile(utf8("17;Orari?;Dalle 9 alle 12\n18;Dove?;In piazza\nCome?;Così;\n"));
    expect(plain.ok.map((r) => r.question)).toEqual(["Come?"]);
    expect(plain.skipped).toEqual([
      { row: 1, line: 1, code: "extra_columns" },
      { row: 2, line: 2, code: "extra_columns" },
    ]);
    // With a first row naming two columns, a third cell is not dropped silently; an empty one is no cell.
    const named = readAnswersFile(utf8("domanda;risposta\nOrari?;Lun-Ven 9-12; Sab 9-11\nDove?;Qui;\n"));
    expect(named.ok.map((r) => [r.question, r.answer])).toEqual([["Dove?", "Qui"]]);
    expect(named.skipped).toEqual([{ row: 2, line: 2, code: "extra_columns", params: { columns: 2 } }]);
    // A column the first row names and the import does not read is no extra cell.
    expect(readAnswersFile(utf8("note;domanda;risposta\nvedi sito;Orari?;9-12\n")).ok.map((r) => [r.question, r.answer])).toEqual([["Orari?", "9-12"]]);
    // A first row naming the question alone: the answer is the next column, and a cell past it is extra.
    expect(readAnswersFile(utf8("domanda;\nOrari?;9-12;x\nDove?;Qui\n")).skipped).toEqual([{ row: 2, line: 2, code: "extra_columns", params: { columns: 2 } }]);
  });

  it("keeps the first rows left out and counts the rest, and builds no valid row past the limit", () => {
    const tiny = readAnswersFile(utf8("x\n".repeat(SKIPPED_KEPT * 3)));
    expect([tiny.skipped.length, tiny.skippedCount, tiny.skipped.at(-1)?.row]).toEqual([SKIPPED_KEPT, SKIPPED_KEPT * 3, SKIPPED_KEPT]);
    const many = readAnswersFile(utf8(Array.from({ length: 30 }, (_, i) => `Q${i}?;A${i}`).join("\n")), 10);
    expect([many.ok.length, many.okCount, many.ok.at(-1)?.question]).toEqual([10, 30, "Q9?"]);
  });

  it("reads quoted cells with separators, doubled quotes and line breaks, and numbers rows and lines", () => {
    const recs = parseDelimited('Domanda;Risposta\r\n"Come rinnovo la carta?\nRinnovo carta d\'identità";"All\'anagrafe; ""su appuntamento"""\r\n\r\n;\r\nOrari?;Dalle 9\r\n');
    expect(recs).toEqual([
      { cells: ["Domanda", "Risposta"], row: 1, line: 1 },
      { cells: ["Come rinnovo la carta?\nRinnovo carta d'identità", 'All\'anagrafe; "su appuntamento"'], row: 2, line: 2 },
      // Rows 3 (empty) and 4 (empty cells) are left out; row 5 starts on line 6 after the line break in row 2.
      { cells: ["Orari?", "Dalle 9"], row: 5, line: 6 },
    ]);
  });

  it("skips a first row naming the columns, in the console's languages; a single letter only with its pair", () => {
    for (const cells of [["Question", "Answer"], ["domande", "risposte"], ['"Q"', "A:"], ["**Pregunta**", "Respuesta"], ["问题", "答案"], ["Fragen", "x"]]) expect(isHeader(cells), cells.join()).toBe(true);
    for (const cells of [["q", "x"], ["Come?", "Così"], ["d", ""]]) expect(isHeader(cells), cells.join()).toBe(false);
    // Only as the first row.
    expect(answerRows(parseDelimited("Come?,Così\nquestion,answer\n")).ok.map((r) => r.question)).toEqual(["Come?", "question"]);
  });

  it("removes the apostrophe an export put before a formula-like cell, and nothing else", () => {
    expect(cellText("'=SUM(A1)")).toBe("=SUM(A1)");
    expect(cellText("'-5 gradi")).toBe("-5 gradi");
    expect(cellText("'Ciao'")).toBe("'Ciao'");
    expect(cellText(" a\r\nb ")).toBe("a\nb");
    // What an export writes is read back as it was.
    const back = answerRows(parseDelimited(csvFile([["question", "answer"], ["=1+1?", "@Ufficio \"Anagrafe\"\n-2"]], "semicolon").slice(1)));
    expect(back.ok).toEqual([{ question: "=1+1?", answer: '@Ufficio "Anagrafe"\n-2', row: 2, line: 2 }]);
    // A text that starts with the apostrophe itself keeps it.
    expect(cellText("''=A1")).toBe("'=A1");
    const kept = answerRows(parseDelimited(csvFile([["question", "answer"], ["'=Q?", "'=A1 is how you write it"]], "comma").slice(1)));
    expect(kept.ok.map((r) => [r.question, r.answer])).toEqual([["'=Q?", "'=A1 is how you write it"]]);
  });

  it("lists each row left out with its place and a code, with the figures of a text too long", () => {
    const long = "x".repeat(VERIFIED_QUESTION_MAX + 1);
    const longAnswer = "y".repeat(VERIFIED_ANSWER_MAX + 2);
    const { ok, skipped } = readAnswersFile(utf8(`question,answer\n,No question\nNo answer,\n${long},a\nq,${longAnswer}\n"multi\nline",bad\u0007\nGood?,Yes\n"Open,never closed\nrest`));
    // Row 6 holds a line break, so row 7 starts on line 8.
    expect(ok).toEqual([{ question: "Good?", answer: "Yes", row: 7, line: 8 }]);
    expect(skipped).toEqual([
      { row: 2, line: 2, code: "question_missing" },
      { row: 3, line: 3, code: "answer_missing" },
      { row: 4, line: 4, code: "question_too_long", params: { length: long.length, max: VERIFIED_QUESTION_MAX } },
      { row: 5, line: 5, code: "answer_too_long", params: { length: longAnswer.length, max: VERIFIED_ANSWER_MAX } },
      { row: 6, line: 6, code: "not_text" },
      { row: 8, line: 9, code: "unclosed_quote" },
    ]);
  });

  it("is named after its source when exported", () => {
    expect(answersFileDisposition("Risposte verificate")).toBe(`attachment; filename="Risposte-verificate.csv"; filename*=UTF-8''Risposte-verificate.csv`);
    expect(answersFileDisposition("Città: FAQ!")).toBe(`attachment; filename="Citta-FAQ.csv"; filename*=UTF-8''Citt%C3%A0-FAQ.csv`);
    expect(answersFileDisposition('"; x=1 ../')).toBe(`attachment; filename="x-1.csv"; filename*=UTF-8''x-1.csv`);
    expect(answersFileDisposition("常见问题")).toBe(`attachment; filename="answers.csv"; filename*=UTF-8''${encodeURIComponent("常见问题")}.csv`);
    expect(answersFileDisposition("—")).toBe(`attachment; filename="answers.csv"; filename*=UTF-8''answers.csv`);
  });
});

/**
 * The time limit of a test that imports files of more than one batch (VERIFIED_IMPORT_ROWS_MAX rows), several times over:
 * about 10 s on CI, past the default 20 s on a slower or busier machine. A test past its limit is not stopped: it would
 * go on importing while the next test runs against the same database.
 */
const IMPORTS_LIMIT = 90_000;

describe.skipIf(!DB)("verified answers as files (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  const tokens: Record<string, string> = {};
  let sourceId: string;
  const request = (token: string, method: string, path: string, init: { json?: unknown; form?: FormData } = {}) =>
    app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(init.json !== undefined ? { "content-type": "application/json" } : {}) },
      body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
    });
  const admin = async (method: string, path: string, json?: unknown, status = 200) => {
    const r = await request(adminKey, method, path, { json });
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const fileForm = (bytes: Uint8Array | string, name = "answers.csv") => {
    const form = new FormData();
    form.append("file", new Blob([typeof bytes === "string" ? utf8(bytes) : bytes]), name);
    return form;
  };
  const importFile = async (bytes: Uint8Array | string, token = adminKey) => {
    const r = await request(token, "POST", `/sources/${sourceId}/answers/import-file`, { form: fileForm(bytes) });
    return { status: r.status, body: await r.json() };
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Answers as files");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    for (const role of ["editor", "viewer"]) {
      const user = await admin("POST", "/users", { email: `${role}@example.com`, name: role, role }, 201);
      tokens[role] = (await redeemLoginCode(sql, await createLoginCode(sql, user.id), 1, { ip: null, userAgent: null }))!.token;
    }
    sourceId = (await admin("POST", "/sources", { name: "Città: FAQ!", type: "answers" }, 201)).id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("imports a file's valid rows and lists the others, and replaces an answer by its first question line", async () => {
    const r = await importFile(
      utf16le('Domanda\tRisposta\r\n"Come rinnovo la carta?\nRinnovo carta d\'identità"\tAll\'anagrafe, su appuntamento.\r\nOrari?\t\'=Dalle 9 alle 12\r\n\tSenza domanda\r\n'),
    );
    expect(r).toEqual({ status: 200, body: { created: 2, updated: 0, unchanged: 0, skipped: [{ row: 4, line: 5, code: "question_missing" }], skippedCount: 1 } });
    const listed = await admin("GET", `/sources/${sourceId}/answers`);
    expect(listed.map((a: { question: string; answer: string }) => [a.question, a.answer]).sort()).toEqual([
      ["Come rinnovo la carta?\nRinnovo carta d'identità", "All'anagrafe, su appuntamento."],
      ["Orari?", "=Dalle 9 alle 12"],
    ]);
    // The same first line replaces; the same row again changes nothing.
    expect((await importFile("Orari?;Dalle 9 alle 13\n")).body).toEqual({ created: 0, updated: 1, unchanged: 0, skipped: [], skippedCount: 0 });
    expect((await importFile("Orari?;Dalle 9 alle 13\n")).body).toEqual({ created: 0, updated: 0, unchanged: 1, skipped: [], skippedCount: 0 });
    expect((await admin("GET", `/sources/${sourceId}`)).status).toBe("succeeded");
  });

  it("answers 200 with zero counts for a file without a valid row", async () => {
    expect(await importFile("question,answer\n,\nsolo domanda\n")).toEqual({
      status: 200,
      body: { created: 0, updated: 0, unchanged: 0, skipped: [{ row: 3, line: 3, code: "answer_missing" }], skippedCount: 1 },
    });
  });

  it("refuses a file that is not CSV text, too large or with too many rows, with the file's code", async () => {
    const code = async (bytes: Uint8Array | string) => {
      const r = await importFile(bytes);
      return [r.status, r.body.error.code, r.body.error.details ?? null];
    };
    expect(await code(new Uint8Array())).toEqual([400, "file_empty", null]);
    expect(await code(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]))).toEqual([400, "file_spreadsheet", null]);
    expect(await code(new Uint8Array([0x61, 0x2c, 0x62, 0x00, 0x0a]))).toEqual([400, "file_binary", null]);
    const many = Array.from({ length: ANSWERS_FILE_ROWS_MAX + 1 }, (_, i) => `Domanda ${i}?,Risposta ${i}.`).join("\n");
    expect(await code(many)).toEqual([400, "file_too_many_rows", { limit: ANSWERS_FILE_ROWS_MAX, rows: ANSWERS_FILE_ROWS_MAX + 1 }]);
    // Over the limit by a byte: the file's own check; far over it: the request's, before the form is read.
    expect(await code(`a,b\n${"x".repeat(ANSWERS_FILE_MAX_BYTES - 3)}`)).toEqual([413, "file_too_large", { limit: ANSWERS_FILE_MAX_BYTES }]);
    expect(await code("x".repeat(ANSWERS_FILE_MAX_BYTES + 100 * 1024))).toEqual([413, "file_too_large", { limit: ANSWERS_FILE_MAX_BYTES }]);
    // Nothing was saved by any of them.
    expect(await admin("GET", `/sources/${sourceId}/answers`)).toHaveLength(2);
    // A request without a file says how to send it.
    const none = await request(adminKey, "POST", `/sources/${sourceId}/answers/import-file`, { form: new FormData() });
    expect(none.status).toBe(400);
  });

  it("saves a file of more rows than one transaction holds in batches, all of them, up to the limit exactly", async () => {
    const src = (await admin("POST", "/sources", { name: "Batches", type: "answers" }, 201)).id;
    // As many as a file may hold (one more is refused above): two batches.
    const rows = ANSWERS_FILE_ROWS_MAX;
    const text = Array.from({ length: rows }, (_, i) => `Batch question ${i}?;Batch answer ${i}.`).join("\n");
    const r = await request(adminKey, "POST", `/sources/${src}/answers/import-file`, { form: fileForm(text) });
    expect(await r.json()).toEqual({ created: rows, updated: 0, unchanged: 0, skipped: [], skippedCount: 0 });
    expect(await admin("GET", `/sources/${src}/answers`)).toHaveLength(rows);
    // Importing it again changes nothing: a stopped import is completed this way.
    const again = await request(adminKey, "POST", `/sources/${src}/answers/import-file`, { form: fileForm(text) });
    expect(await again.json()).toEqual({ created: 0, updated: 0, unchanged: rows, skipped: [], skippedCount: 0 });
    // 2000 rows, twice: some 25 s on a laptop's test database.
  }, IMPORTS_LIMIT);

  it("embeds a batch's new rows together, a request's worth at a time, each with its own vector, and rows already indexed not again", async () => {
    const calls: number[] = [];
    const ingest = s.ingest as { embeddings: unknown };
    // A vector of its own for each text (its row's number), so a vector given to another row shows.
    const own = (t: string) => [Number(/\d+/.exec(t)![0]), 1, 2];
    ingest.embeddings = { id: "fake", model: "answers-model", batchSize: 64, embed: async (texts: string[]) => (calls.push(texts.length), texts.map(own)) };
    try {
      const src = (await admin("POST", "/sources", { name: "Embedded", type: "answers" }, 201)).id;
      const rows = VERIFIED_IMPORT_ROWS_MAX + 2;
      const row = (i: number, more = "") => `Embedded question ${i}?;Embedded answer ${i}.${more}`;
      const text = Array.from({ length: rows }, (_, i) => row(i)).join("\n");
      const send = async (t: string) => (await request(adminKey, "POST", `/sources/${src}/answers/import-file`, { form: fileForm(t) })).json();
      expect(await send(text)).toMatchObject({ created: rows });
      // Batch 1: 1000 texts in requests of 64; batch 2: the last two.
      expect(calls).toEqual([...Array(15).fill(64), 40, 2]);
      const stored = await sql<{ title: string; v: string }[]>`
        SELECT d.title, c.embedding::text AS v FROM chunks c JOIN documents d ON d.id = c.document_id
        WHERE d.source_id = ${src} AND c.embedding_model = 'answers-model' AND c.embedding IS NOT NULL`;
      expect(stored).toHaveLength(rows);
      expect(stored.filter((c) => JSON.stringify(JSON.parse(c.v)) !== JSON.stringify(own(c.title)))).toEqual([]);
      // The same file again embeds nothing; one changed row is embedded alone.
      calls.length = 0;
      expect(await send(text)).toMatchObject({ unchanged: rows });
      expect(calls).toEqual([]);
      expect(await send(text.replace(row(7), row(7, " Updated.")))).toMatchObject({ updated: 1, unchanged: rows - 1 });
      expect(calls).toEqual([1]);
    } finally {
      ingest.embeddings = null;
    }
    // 1002 rows, three times.
  }, IMPORTS_LIMIT);

  it("says what it saved when a later batch fails, and importing the file again finishes it", async () => {
    const src = (await admin("POST", "/sources", { name: "Stops midway", type: "answers" }, 201)).id;
    const rows = VERIFIED_IMPORT_ROWS_MAX + 2;
    const text = Array.from({ length: rows }, (_, i) => `Stop question ${i}?;Stop answer ${i}.`).join("\n");
    // The second batch fails in the database.
    await sql.unsafe(`CREATE FUNCTION stop_import() RETURNS trigger AS $$ BEGIN IF NEW.question = 'Stop question ${rows - 1}?' THEN RAISE EXCEPTION 'stopped'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER stop_import BEFORE INSERT ON verified_answers FOR EACH ROW EXECUTE FUNCTION stop_import();`);
    try {
      const r = await request(adminKey, "POST", `/sources/${src}/answers/import-file`, { form: fileForm(text) });
      expect(r.status).toBe(500);
      expect((await r.json()).error).toMatchObject({ code: "import_incomplete", details: { created: VERIFIED_IMPORT_ROWS_MAX, updated: 0, unchanged: 0, cause: "internal_error" } });
      expect(await admin("GET", `/sources/${src}/answers`)).toHaveLength(VERIFIED_IMPORT_ROWS_MAX);
    } finally {
      await sql.unsafe("DROP TRIGGER stop_import ON verified_answers; DROP FUNCTION stop_import();");
    }
    const again = await request(adminKey, "POST", `/sources/${src}/answers/import-file`, { form: fileForm(text) });
    expect(await again.json()).toEqual({ created: 2, updated: 0, unchanged: VERIFIED_IMPORT_ROWS_MAX, skipped: [], skippedCount: 0 });
    // 1002 rows, twice.
  }, IMPORTS_LIMIT);

  it("lists the earlier of two rows with the same first question line, and imports the later", async () => {
    const src = (await admin("POST", "/sources", { name: "Dups", type: "answers" }, 201)).id;
    const r = await request(adminKey, "POST", `/sources/${src}/answers/import-file`, { form: fileForm("Orari?;Anagrafe: 9-12\nDove?;Qui\n orari? ;Biblioteca: 14-18\n") });
    expect(await r.json()).toEqual({ created: 2, updated: 0, unchanged: 0, skipped: [{ row: 1, line: 1, code: "duplicate_question", params: { row: 3 } }], skippedCount: 1 });
    expect((await admin("GET", `/sources/${src}/answers`)).map((a: { answer: string }) => a.answer).sort()).toEqual(["Biblioteca: 14-18", "Qui"]);
  });

  it("exports the answers as a CSV file named after the source, with the columns named as asked", async () => {
    const r = await request(tokens.viewer!, "GET", `/sources/${sourceId}/answers/export?separator=semicolon&question=Domanda&answer=%3DRisposta`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/csv; charset=utf-8; header=present");
    expect(r.headers.get("content-disposition")).toBe(`attachment; filename="Citta-FAQ.csv"; filename*=UTF-8''Citt%C3%A0-FAQ.csv`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    expect(text.startsWith(`"Domanda";"'=Risposta"\r\n`)).toBe(true);
    expect(text).toContain(`"Orari?";"Dalle 9 alle 13"\r\n`);
    expect(text).toContain(`"Come rinnovo la carta?\nRinnovo carta d'identità";"All'anagrafe, su appuntamento."\r\n`);
    expect(text.endsWith("\r\n")).toBe(true);
    // Defaults: comma and English column names; and what was exported imports back unchanged.
    const plain = await request(adminKey, "GET", `/sources/${sourceId}/answers/export`);
    const csv = new Uint8Array(await plain.arrayBuffer());
    expect(new TextDecoder().decode(csv).split("\r\n")[0]).toBe('"question","answer"');
    expect((await importFile(csv)).body).toEqual({ created: 0, updated: 0, unchanged: 2, skipped: [], skippedCount: 0 });
    // Column names are at most 60 characters.
    expect((await request(adminKey, "GET", `/sources/${sourceId}/answers/export?question=${"x".repeat(61)}`)).status).toBe(400);
  });

  it("lets every role that reads answers export them, and only roles that write knowledge import", async () => {
    expect((await request(tokens.editor!, "GET", `/sources/${sourceId}/answers/export`)).status).toBe(200);
    expect((await importFile("Nuova?,Sì.\n", tokens.editor!)).body.created).toBe(1);
    const refused = await importFile("Altra?,No.\n", tokens.viewer!);
    expect([refused.status, refused.body.error.code]).toEqual([403, "forbidden"]);
    expect(await admin("GET", `/sources/${sourceId}/answers`)).toHaveLength(3);
  });

  it("works only on answers sources", async () => {
    const manual = (await admin("POST", "/sources", { name: "Docs", type: "manual" }, 201)).id;
    expect((await request(adminKey, "GET", `/sources/${manual}/answers/export`)).status).toBe(400);
    expect((await request(adminKey, "POST", `/sources/${manual}/answers/import-file`, { form: fileForm("a,b\n") })).status).toBe(400);
    expect((await request(adminKey, "GET", "/sources/src_missing/answers/export")).status).toBe(404);
  });
});
