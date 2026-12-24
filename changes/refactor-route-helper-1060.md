### Changed

- **For who works on the code: the route a request was answered by is read in one way everywhere.** The log lines
  written where an error is answered read it through `apps/server/src/http/handlerRoute.ts`, as the access log, the
  metrics and the activity log already did. Nothing reads `c.req.routePath`, which the next version of the web
  framework no longer has. The log lines are the same.

## Per i clienti
