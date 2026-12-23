### New

- **API: why an MCP server does not connect, in Overview too.** Each of `attention.failedMcpServers` of
  `GET /v1/admin/overview` has `code`, the `lastErrorCode` of `GET /v1/admin/mcp-servers` (`secret_unreadable` while its
  stored headers cannot be read). Both consoles say the reason in words, such as «The server there did not answer in
  time.», instead of one sentence for every failure. A server whose stored headers can be read again is no longer listed
  for that old error, as on the MCP servers page. No migration.

## Per i clienti

### Modifiche

- **Panoramica: perché un server MCP non risponde.** «Da controllare» dice il motivo, per esempio che il server non ha
  risposto in tempo o che il suo certificato non è valido.
