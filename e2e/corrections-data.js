// A conversation whose visitor gave their contacts, as the server stores it, for the specs of «Correct this answer»
// (corrections.spec.js, console-next-corrections.spec.js). Made-up details nobody can have: "+39 000…" numbers.
import { randomBytes } from "node:crypto";
import { withTestDatabase } from "./helpers.js";

/** Words no other spec's knowledge holds, with no digits (a run of digits could be masked as personal data). */
export const unique = () => Date.now().toString().replace(/\d/g, (d) => "qwzxkvjyph"[d]);

export const question = (word) => `Quando apre l'anagrafe ${word}? Scrivetemi a luca.verdi@example.com`;
const REPLY = "Scriveremo a Luca.Verdi@example.com. L'anagrafe risponde al +39 000 111 2222, dalle 9 alle 12 [1].";

/**
 * Stores it on the demo widget `widgetId` of `database`, the reply rated down; `long`: with more files than are
 * compared, a picture and an action the assistant used. Returns its ids and `remove`, which deletes it.
 */
export function visitorConversation(word, widgetId, database, { long = false } = {}) {
  const id = (kind) => `${kind}_${randomBytes(10).toString("hex")}`;
  const conv = { id: id("conv"), reply: id("msg"), title: `Orari ${word}` };
  const at = (seconds) => new Date(Date.now() - 60_000 + seconds * 1000);
  return withTestDatabase(async (sql) => {
    // The specs all check as one key: each conversation starts with its minute's checks unused.
    await sql`DELETE FROM rate_limits WHERE key LIKE 'visitor-data:%'`;
    const [w] = await sql`SELECT tenant_id, assistant_id FROM widgets WHERE id = ${widgetId}`;
    const of = { tenant_id: w.tenant_id, conversation_id: conv.id };
    await sql`INSERT INTO conversations ${sql({ id: conv.id, tenant_id: w.tenant_id, assistant_id: w.assistant_id, widget_id: widgetId, subject_id: `anon:e2e-${word}`, subject_kind: "anonymous", title: conv.title, created_at: at(0), updated_at: at(3) })}`;
    const [asked, run] = [id("msg"), id("run")];
    await sql`INSERT INTO messages ${sql({ ...of, id: asked, role: "user", content: question(word), status: "complete", created_at: at(1) })}`;
    await sql`INSERT INTO messages ${sql({
      ...of, id: conv.reply, role: "assistant", content: REPLY, status: "complete", feedback: "down", run_id: run, created_at: at(2),
      citations: sql.json([{ index: 1, documentId: "doc_e2e", title: "Orari", url: null }]), tool_calls: sql.json(long ? [{ name: "stato_pratica", isError: false }] : []),
    })}`;
    await sql`INSERT INTO runs ${sql({ ...of, id: run, widget_id: widgetId, user_message_id: asked, assistant_message_id: conv.reply, status: "completed", model_alias: "standard", assistant_version: 1, input_tokens: 1, output_tokens: 1, created_at: at(1), finished_at: at(2) })}`;
    const file = { ...of, message_id: asked, size: 1, data: Buffer.from("x") };
    if (long) await sql`INSERT INTO attachments ${sql({ ...file, id: id("att"), media_type: "image/png", name: "modulo.png", text: null })}`;
    for (let i = 0; long && i < 9; i++) await sql`INSERT INTO attachments ${sql({ ...file, id: id("att"), media_type: "text/plain", name: `allegato-${i + 1}.txt`, text: `${i} ${"Modulo di richiesta. ".repeat(2850)}` })}`;
    const remove = () => withTestDatabase((again) => again`DELETE FROM conversations WHERE id = ${conv.id}`, database);
    return { ...conv, assistantId: w.assistant_id, remove };
  }, database);
}
