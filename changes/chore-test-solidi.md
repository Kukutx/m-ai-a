### Changed

- **Tests need a database of their own**: `pnpm e2e` refuses to start without `E2E_DATABASE_URL`, and `pnpm test:db` without `TEST_DATABASE_URL`, instead of using a PostgreSQL on `localhost:5432`, which may hold another program's data. The browser-test database needs `e2e` in its name, as before.
- **Browser tests side by side**: each `pnpm e2e` run takes three free ports unless `E2E_PORT` names them (then it and the next two, as before), and a second run given the same `E2E_DATABASE_URL` stops at its start with a clear message instead of dropping the first run's database under it. The server tests' local test servers take free ports too.

### Fixes

- **Tests that failed now and then**: the passkey sign-out test checks the order of the two changes in the database, not the order of the two answers; the tests that import files of more than 1,000 verified answers have the time they need on a busy machine; the widget's unit tests no longer look up a name on the network after a test ends; a retried pause test no longer meets the first attempt's widget.
