/** With TEST_DATABASES above 1, in each worker before its test file: TEST_DATABASE_URL is the worker's own database. */
const worker = process.env.VITEST_POOL_ID;
if (process.env.TEST_DATABASE_URL && worker !== "1") {
  const own = process.env[`TEST_DATABASE_URL_${worker}`];
  if (!own) throw new Error(`Worker ${worker} has no database of its own: TEST_DATABASES is ${process.env.TEST_DATABASES}.`);
  process.env.TEST_DATABASE_URL = own;
}

export {};
