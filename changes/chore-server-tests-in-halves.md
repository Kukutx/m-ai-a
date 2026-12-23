### Changed

- **The server's tests run three files at a time in CI.** For who works on the code: `test (22)` and `test (26)` keep their names and take about half the time. Each of the three workers has a database of its own on the same PostgreSQL. On your machine the tests go on using one database, one file after another; `TEST_DATABASES=3` runs them as CI does, the other databases made beside the first as `<name>_2` and `<name>_3`.

## Per i clienti
