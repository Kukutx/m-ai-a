### Changed

- **An upgrade keeps the servers still at work waiting for less.** Each pending database migration runs in a transaction of
  its own, so the tables one of them locks are free again when it ends; until now they stayed locked until the last one had
  ended. When one fails, those before it stay, the servers of the version before go on, and the next start goes on from the
  one that failed; the error at start-up names it. A new, empty database still gets all of them or none.

## Per i clienti
