/**
 * Rows of one organization in every table that points to another table of the same organization, for the tests of
 * those links (migration 073 and deploy/check-tenant-links.sql). `full`: a row in each of those tables; otherwise only
 * the rows other tables point to (assistant, widget, console user, source, document, conversation, message, channel
 * thread, quality test suite), as the other organization of a test. Ids are `<tenant>_<what>`; written with plain
 * SQL, as the schema of the migration under test has it.
 */
import type { Sql } from "../../src/db/pool.js";

export async function seedTenant(sql: Sql, t: string, full: boolean): Promise<void> {
  const id = (what: string) => `${t}_${what}`;
  await sql`INSERT INTO tenants (id, name) VALUES (${t}, ${`Organization ${t}`})`;
  await sql`INSERT INTO assistants (id, tenant_id, name, greeting) VALUES (${id("asst")}, ${t}, 'Assistant', 'Hello')`;
  await sql`INSERT INTO widgets (id, tenant_id, assistant_id, name, theme, features, identity_secret)
            VALUES (${id("wid")}, ${t}, ${id("asst")}, 'Site', '{}', '{}', ${`secret-${t}-0123456789abcdef`})`;
  await sql`INSERT INTO console_users (id, tenant_id, email, role) VALUES (${id("user")}, ${t}, ${`${t}@example.com`}, 'admin')`;
  await sql`INSERT INTO knowledge_sources (id, tenant_id, name, type) VALUES (${id("src")}, ${t}, 'Pages', 'manual')`;
  await sql`INSERT INTO documents (id, tenant_id, source_id, external_id, title, content_hash)
            VALUES (${id("doc")}, ${t}, ${id("src")}, ${`ext-${t}`}, 'Page', 'h')`;
  await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind)
            VALUES (${id("conv")}, ${t}, ${id("asst")}, ${id("wid")}, ${`visitor-${t}`}, 'anonymous')`;
  await sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status)
            VALUES (${id("msg")}, ${t}, ${id("conv")}, 'user', 'A question', 'complete')`;
  await sql`INSERT INTO channel_threads (id, tenant_id, widget_id, address) VALUES (${id("thr")}, ${t}, ${id("wid")}, ${`+39000${t}`})`;
  await sql`INSERT INTO eval_suites (id, tenant_id, assistant_id, name) VALUES (${id("suite")}, ${t}, ${id("asst")}, 'Suite')`;
  if (!full) return;

  await sql`UPDATE conversations SET assignee_id = ${id("user")} WHERE id = ${id("conv")}`;
  await sql`UPDATE channel_threads SET conversation_id = ${id("conv")} WHERE id = ${id("thr")}`;
  await sql`INSERT INTO assistant_versions (assistant_id, tenant_id, version, config) VALUES (${id("asst")}, ${t}, 1, '{}')`;
  await sql`INSERT INTO chunks (id, tenant_id, source_id, document_id, ord, content, search_text, access)
            VALUES (${id("chunk")}, ${t}, ${id("src")}, ${id("doc")}, 0, 'A passage', 'a passage', '{}')`;
  await sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status)
            VALUES (${id("answer")}, ${t}, ${id("conv")}, 'assistant', '', 'streaming')`;
  await sql`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version)
            VALUES (${id("run")}, ${t}, ${id("conv")}, ${id("wid")}, ${id("msg")}, 'running', 'default', 1)`;
  await sql`INSERT INTO attachments (id, tenant_id, conversation_id, message_id, media_type, size, data)
            VALUES (${id("file")}, ${t}, ${id("conv")}, ${id("msg")}, 'text/plain', 1, '\\x41')`;
  await sql`INSERT INTO channel_connections (widget_id, tenant_id, provider) VALUES (${id("wid")}, ${t}, 'telegram')`;
  await sql`INSERT INTO channel_inbound (id, tenant_id, widget_id, thread_id, provider_message_id, kind, sent_at)
            VALUES (${id("in")}, ${t}, ${id("wid")}, ${id("thr")}, ${`pm-${t}`}, 'text', now())`;
  await sql`INSERT INTO channel_outbound (id, tenant_id, widget_id, thread_id, conversation_id, source, kind, text)
            VALUES (${id("out")}, ${t}, ${id("wid")}, ${id("thr")}, ${id("conv")}, ${`msg:${t}`}, 'text', 'An answer')`;
  await sql`INSERT INTO eval_cases (id, suite_id, tenant_id, question) VALUES (${id("case")}, ${id("suite")}, ${t}, 'A question')`;
  await sql`INSERT INTO eval_runs (id, tenant_id, suite_id, assistant_id, assistant_version) VALUES (${id("evrun")}, ${t}, ${id("suite")}, ${id("asst")}, 1)`;
  await sql`INSERT INTO handoff_proposals (message_id, conversation_id, tenant_id, offer_only) VALUES (${id("answer")}, ${id("conv")}, ${t}, false)`;
  await sql`INSERT INTO handoff_waits (conversation_id, tenant_id, requested_at, expires_at) VALUES (${id("conv")}, ${t}, now(), now() + interval '1 hour')`;
  await sql`INSERT INTO message_authors (message_id, conversation_id, tenant_id, author_id) VALUES (${id("msg")}, ${id("conv")}, ${t}, ${id("user")})`;
  await sql`INSERT INTO saved_replies (id, tenant_id, owner_id, title, body) VALUES (${id("reply")}, ${t}, ${id("user")}, 'Hours', 'We open at 9')`;
  await sql`INSERT INTO suggestion_checks (assistant_id, tenant_id, language, text_hash, answered, quotes_ready) VALUES (${id("asst")}, ${t}, 'it', 'h', true, true)`;
  await sql`INSERT INTO suggestion_items (id, tenant_id, origin, assistant_id, external_id, language, text, rank)
            VALUES (${id("sugga")}, ${t}, 'answers', ${id("asst")}, 'e1', 'it', 'Orari?', 1)`;
  await sql`INSERT INTO suggestion_items (id, tenant_id, origin, source_id, external_id, language, text, rank)
            VALUES (${id("suggf")}, ${t}, 'feed', ${id("src")}, 'e2', 'it', 'Tributi?', 1)`;
  await sql`INSERT INTO suggestion_origins (assistant_id, tenant_id, language, text_hash, origin) VALUES (${id("asst")}, ${t}, 'it', 'h', 'top-question')`;
  await sql`INSERT INTO suggestion_runs (assistant_id, tenant_id) VALUES (${id("asst")}, ${t})`;
  await sql`INSERT INTO verified_answers (id, tenant_id, source_id, document_id, question, answer)
            VALUES (${id("va")}, ${t}, ${id("src")}, ${id("doc")}, 'Orari?', 'Dalle 9')`;
  await sql`INSERT INTO jobs (id, tenant_id, type, payload) VALUES (${id("job")}, ${t}, 'ingest_source', '{}')`;
  await sql`INSERT INTO topic_reports (id, tenant_id, days, period_from, period_to, trigger)
            VALUES (${id("topics")}, ${t}, 7, now() - interval '7 days', now(), 'manual')`;
}
