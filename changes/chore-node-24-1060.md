### Before you upgrade

- **Node.js 24 or later is required** (it was 22.19; Node.js 22 gets no more fixes after 2027-04-30). The Docker image
  is not affected: it already runs Node.js 26. A server run without Docker, from a `pnpm deploy` folder, needs Node.js 24
  or later on its host before the update.

### Changed

- **The code is tested on Node.js 24 and 26**, the oldest supported version and the one the Docker image runs: the check
  `test (22)` is now `test (24)`.

## Per i clienti

### Prima di aggiornare

- **Chi fa girare il server senza Docker deve avere Node.js 24 o successivo** (prima bastava la versione 22.19). Con
  Docker non c'è nulla da fare.
