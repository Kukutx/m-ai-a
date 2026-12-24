/**
 * What the visitor or a page tool answers to a run is kept only until the run has used it: then the row says that there
 * was an answer and no longer what it was. An answer no run took is emptied by the hourly round (lib/retention.ts).
 * Against Postgres (TEST_DATABASE_URL; its schema is dropped and recreated).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../src/db/migrate.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { createTenant } from "../src/db/store.js";
import { emptyUsedAnswers } from "../src/lib/retention.js";
import { answerQuestion, bindingOf, closeQuestion, recordQuestion, takeAnswer } from "../src/runs/inputs.js";

const DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB)("the answers to a run's questions (postgres)", () => {
  let sql: Sql;
  let tenantId: string;
  const RUN = "run_answers";
  const ENDED = "run_ended";
  const b = bindingOf("read_form", { field: "name" }, "v1");
  const ANSWER = { approved: null, output: { name: "Mario Rossi" }, isError: false };

  const row = async (callId: string, runId = RUN) =>
    (await sql<{ data: unknown; taken: boolean }[]>`SELECT data, taken_at IS NOT NULL AS taken FROM run_inputs WHERE run_id = ${runId} AND call_id = ${callId}`)[0];
  const answered = async (callId: string, runId = RUN) => {
    expect(await recordQuestion(sql, runId, callId, b, 60_000)).toBe(true);
    expect(await answerQuestion(sql, runId, callId, ANSWER)).toBe("accepted");
  };

  beforeAll(async () => {
    // One connection for each of the takers of a round, and one more.
    sql = createSql(DB!, 9);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    tenantId = await createTenant(sql, "Answers");
    await sql`INSERT INTO assistants (id, tenant_id, name, greeting) VALUES ('ast_ans', ${tenantId}, 'A', 'Hi')`;
    await sql`INSERT INTO widgets (id, tenant_id, assistant_id, name, identity_secret, features, theme) VALUES ('wgt_ans', ${tenantId}, 'ast_ans', 'W', 'x', '{}', '{}')`;
    await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) VALUES ('cnv_ans', ${tenantId}, 'ast_ans', 'wgt_ans', 'anon', 'anonymous')`;
    await sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status) VALUES ('msg_ans', ${tenantId}, 'cnv_ans', 'user', 'Hi', 'complete')`;
    await sql`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version, finished_at) VALUES (${ENDED}, ${tenantId}, 'cnv_ans', 'wgt_ans', 'msg_ans', 'cancelled', 'standard', 1, now())`;
    await sql`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version) VALUES (${RUN}, ${tenantId}, 'cnv_ans', 'wgt_ans', 'msg_ans', 'running', 'standard', 1)`;
  });

  beforeEach(async () => {
    await sql`DELETE FROM run_inputs`;
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("the run gets the whole answer, and the row keeps that there was one, not what it said", async () => {
    await answered("call_1");
    expect(await takeAnswer(sql, RUN, "call_1", b)).toEqual(ANSWER);
    expect(await row("call_1")).toEqual({ data: {}, taken: true });
  });

  it("only one of several takers gets it", async () => {
    for (let round = 0; round < 25; round++) {
      const callId = `call_${round}`;
      await answered(callId);
      const got = await Promise.all(Array.from({ length: 8 }, () => takeAnswer(sql, RUN, callId, b)));
      expect(got.filter(Boolean)).toEqual([ANSWER]);
    }
  });

  it("an answer for another call is not taken, and stays for its own", async () => {
    await answered("call_1");
    expect(await takeAnswer(sql, RUN, "call_1", bindingOf("read_form", { field: "phone" }, "v1"))).toBeNull();
    expect(await row("call_1")).toEqual({ data: ANSWER, taken: false });
    expect(await takeAnswer(sql, RUN, "call_1", b)).toEqual(ANSWER);
  });

  it("a second answer finds the question answered, before and after the run took the first; a closed one stays closed", async () => {
    await answered("call_1");
    expect(await answerQuestion(sql, RUN, "call_1", ANSWER)).toBe("answered");
    await takeAnswer(sql, RUN, "call_1", b);
    expect(await answerQuestion(sql, RUN, "call_1", ANSWER)).toBe("answered");
    // The run's last look, after it closed the question: nothing comes back twice.
    await closeQuestion(sql, RUN, "call_1");
    expect(await answerQuestion(sql, RUN, "call_1", ANSWER)).toBe("answered");
    expect(await takeAnswer(sql, RUN, "call_1", b)).toBeNull();
    expect(await row("call_1")).toEqual({ data: {}, taken: true });

    await recordQuestion(sql, RUN, "call_2", b, 60_000);
    await closeQuestion(sql, RUN, "call_2");
    expect(await answerQuestion(sql, RUN, "call_2", ANSWER)).toBe("closed");
  });

  it("the round empties what a run took, what a run that ended left and what waited a day; not an answer or a question of a run under way", async () => {
    // Taken, and not emptied then.
    await answered("call_taken");
    await sql`UPDATE run_inputs SET taken_at = now() - interval '3 days' WHERE call_id = 'call_taken'`;
    // A row with an answer and nothing else.
    await sql`INSERT INTO run_inputs (run_id, call_id, data) VALUES (${ENDED}, 'call_plain', ${sql.json(ANSWER)})`;
    await answered("call_left", ENDED);
    await answered("call_day");
    await sql`UPDATE run_inputs SET answered_at = now() - interval '25 hours' WHERE call_id = 'call_day'`;
    await answered("call_fresh");
    await recordQuestion(sql, RUN, "call_open", b, 60_000);

    expect(await emptyUsedAnswers(sql)).toBe(4);
    for (const [callId, runId] of [["call_taken", RUN], ["call_plain", ENDED], ["call_left", ENDED], ["call_day", RUN]] as const) {
      expect(await row(callId, runId), callId).toEqual({ data: {}, taken: true });
    }
    // An emptied answer is not taken as one, and its question stays answered.
    expect(await takeAnswer(sql, ENDED, "call_left", b)).toBeNull();
    expect(await answerQuestion(sql, ENDED, "call_left", ANSWER)).toBe("answered");
    expect(await row("call_fresh")).toEqual({ data: ANSWER, taken: false });
    expect(await row("call_open")).toEqual({ data: null, taken: false });
    expect(await answerQuestion(sql, RUN, "call_open", ANSWER)).toBe("accepted");
    expect(await emptyUsedAnswers(sql)).toBe(0);
  });

  it("the round goes on past one batch", async () => {
    await sql`INSERT INTO run_inputs (run_id, call_id, data) SELECT ${ENDED}, 'call_' || g, '{"output":"x"}' FROM generate_series(1, 1201) g`;
    expect(await emptyUsedAnswers(sql)).toBe(1201);
    expect(await sql`SELECT 1 FROM run_inputs WHERE data <> '{}'`).toHaveLength(0);
  });
});
