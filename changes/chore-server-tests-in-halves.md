### Changed

- **The server's tests run three files at a time in CI.** For who works on the code: `test (22)` and `test (26)` keep their names and take about half the time. Each of the three workers has a database of its own on the same PostgreSQL. On your machine the tests go on using one database, one file after another; `TEST_DATABASES=3` runs them as CI does, the other databases made beside the first as `<name>_worker2` and `<name>_worker3`. There the drops of a schema take turns: one holds about 2,000 locks on PostgreSQL 16 and 2,550 on 18, in a table all databases share, which holds about 7,800 and 8,700 by default.

## Per i clienti
