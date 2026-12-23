### Changed

- **The server's tests run two files at a time in CI.** For who works on the code: `test (22)` and `test (26)` keep their names and take about half the time. Each of the two workers has a database of its own on the same PostgreSQL. On your machine the tests go on using one database, one file after another; `TEST_DATABASES=2` runs them as CI does, the second database made beside the first as `<name>_2`.

## Per i clienti
