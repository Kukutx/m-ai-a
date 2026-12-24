// A conversation in which a colleague answered what the assistant could not, for the scenarios of «Use as verified answer».
import { randomBytes } from "node:crypto";
import { withTestDatabase } from "./helpers.js";

const id = (prefix) => `${prefix}_E2ETR${randomBytes(8).toString("hex").toUpperCase()}`;

/** On the widget `widgetId`, with `tag` in the question; { cid, title, question, erase }. */
export async function answeredByColleague(widgetId, tag, database) {
  const cid = id("conv");
  const title = `Tesserino ${tag}`;
  const question = `Dove si ritira il tesserino ${tag}? Il mio numero è 333 1234567`;
  const lines = [
    ["user", question, null],
    ["assistant", "Non ho trovato questa informazione.", null],
    ["user", "Vorrei parlare con un operatore", null],
    ["assistant", "Buongiorno signora Verdi, il tesserino si ritira allo sportello 4. La richiamo al 333 1234567.", "Anna"],
  ];
  const start = Date.now() - 10 * 60_000;
  await withTestDatabase(async (sql) => {
    const [w] = await sql`SELECT tenant_id, assistant_id FROM widgets WHERE id = ${widgetId}`;
    const at = new Date(start);
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: w.tenant_id, assistant_id: w.assistant_id, widget_id: widgetId, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, handoff_reason: "Chiede un operatore" })}`;
    for (const [i, [role, content, author]] of lines.entries())
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: w.tenant_id, conversation_id: cid, role, content, status: "complete", author_name: author, created_at: new Date(start + i * 60_000) })}`;
  }, database);
  return {
    cid,
    title,
    masked: `Dove si ritira il tesserino ${tag}? Il mio numero è`,
    erase: () => withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id = ${cid}`, database),
  };
}

/** The verified answers whose question has `tag`; `erase` deletes them after, with the source a window made for the first one. */
export async function savedAnswers(request, adminKey, tag, { erase = false } = {}) {
  const call = (method, path) => request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${adminKey}` } });
  const found = [];
  for (const source of (await (await call("GET", "/sources")).json()).filter((s) => s.type === "answers")) {
    const all = await (await call("GET", `/sources/${source.id}/answers`)).json();
    const mine = all.filter((a) => a.question.includes(tag));
    found.push(...mine);
    if (!erase || !mine.length) continue;
    if (mine.length === all.length && ["Verified answers", "Risposte verificate"].includes(source.name)) await call("DELETE", `/sources/${source.id}`);
    else for (const a of mine) await call("DELETE", `/sources/${source.id}/answers/${a.id}`);
  }
  return found;
}
