### Changed

- **The web framework the server is built on is at its new major version, hono 5.0.5.** It was 4.13; version 4 gets
  security fixes only, until the end of April 2027. Nothing changes for who calls the API or uses the consoles. For who
  works on the code: after `next()` a middleware reads the route that answered through
  `apps/server/src/http/handlerRoute.ts`, since hono now puts its own route back there; `c.json()` refuses a value that
  is not JSON (`undefined`), which used to be an empty answer.

## Per i clienti
