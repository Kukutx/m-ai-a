/**
 * With TEST_DATABASES above 1, once before the tests: makes, beside the database of TEST_DATABASE_URL, one for each
 * worker after the first (`<name>_worker2`, `<name>_worker3` …) and says where it is in TEST_DATABASE_URL_<worker>,
 * which ownDatabase.ts reads. One left by an earlier run is used again.
 *
 * In each, dropping a schema waits for the same in another. A drop holds a lock for every table, index, function and
 * constraint in it until it commits (some 2,000 on PostgreSQL 16, 2,550 on 18), and all databases share one table of
 * locks, with room for about 7,800 and 8,700 by default: three drops at once would nearly fill it. The turn is a lock on
 * a table every database of the server shares (comments on databases and roles, which nothing here writes), taken as
 * the drop starts and kept until it commits; an advisory lock counts in its own database only.
 * Making it takes a superuser; it then runs with that user's rights, so an ordinary user's drop in a database it was
 * left in goes on as before.
 */
import postgres from "postgres";

const ONE_DROP_AT_A_TIME = `
  CREATE SCHEMA IF NOT EXISTS test_setup;
  CREATE OR REPLACE FUNCTION test_setup.one_drop_at_a_time() RETURNS event_trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    BEGIN LOCK TABLE pg_catalog.pg_shdescription IN SHARE UPDATE EXCLUSIVE MODE; END $$;
  DROP EVENT TRIGGER IF EXISTS one_drop_at_a_time;
  CREATE EVENT TRIGGER one_drop_at_a_time ON ddl_command_start WHEN TAG IN ('DROP SCHEMA') EXECUTE FUNCTION test_setup.one_drop_at_a_time();`;

export default async function (): Promise<void> {
  const first = process.env.TEST_DATABASE_URL;
  // Without it the tests that need a database would be skipped, and the run green.
  if (!first) throw new Error("TEST_DATABASES asks for databases of its own for each worker, but TEST_DATABASE_URL is not set.");
  const open = (url: string) => postgres(url, { max: 1, onnotice: () => {} });
  const sql = open(first);
  try {
    await sql.unsafe(ONE_DROP_AT_A_TIME);
    for (let worker = 2; worker <= Number(process.env.TEST_DATABASES); worker++) {
      const url = new URL(first);
      const name = `${decodeURIComponent(url.pathname.slice(1))}_worker${worker}`;
      url.pathname = `/${encodeURIComponent(name)}`;
      if (!(await sql`SELECT 1 FROM pg_database WHERE datname = ${name}`).length) await sql`CREATE DATABASE ${sql(name)}`;
      const own = open(url.toString());
      await own.unsafe(ONE_DROP_AT_A_TIME).finally(() => own.end());
      process.env[`TEST_DATABASE_URL_${worker}`] = url.toString();
    }
  } finally {
    await sql.end();
  }
}
