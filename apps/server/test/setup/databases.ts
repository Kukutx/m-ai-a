/**
 * With TEST_DATABASES above 1, once before the tests: makes, beside the database of TEST_DATABASE_URL, one for each
 * worker after the first (`<name>_2`, `<name>_3` …) and says where it is in TEST_DATABASE_URL_<worker>, which
 * ownDatabase.ts reads. One left by an earlier run is used again.
 */
import postgres from "postgres";

export default async function (): Promise<void> {
  const first = process.env.TEST_DATABASE_URL;
  if (!first) return; // what needs a database is skipped
  const sql = postgres(first, { max: 1 });
  try {
    for (let worker = 2; worker <= Number(process.env.TEST_DATABASES); worker++) {
      const url = new URL(first);
      const name = `${decodeURIComponent(url.pathname.slice(1))}_${worker}`;
      url.pathname = `/${encodeURIComponent(name)}`;
      if (!(await sql`SELECT 1 FROM pg_database WHERE datname = ${name}`).length) await sql`CREATE DATABASE ${sql(name)}`;
      process.env[`TEST_DATABASE_URL_${worker}`] = url.toString();
    }
  } finally {
    await sql.end();
  }
}
