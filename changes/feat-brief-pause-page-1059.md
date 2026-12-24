### New

- **"Back soon" in the place of a bare error, when the service does not answer.** While the server is replaced, switched
  off or too busy, whoever opens a page reads that the service will be back soon, in Italian or English, with the
  installation's name, logo and colour once written in it, and the page loads itself again when the server is ready. A
  program gets JSON, with the error code `busy`. It is in `deploy/unavailable`
  ([how each front gives it](docs/operations.md#when-the-service-does-not-answer)): on a single server Caddy gives it
  from the installation on; for Apache with Passenger there are lines for the site's `.htaccess`; for Kubernetes the
  chart's README says what each ingress controller takes.

### Changed

- **On a single server an upgrade is a short wait, no longer a series of errors.** What is asked while the server's container is being
  replaced waits for the new one, up to 20 seconds, a question to the assistant included; until now it got a 502 for
  about 2 to 6 seconds. A server already installed gets this, and the page, by running `install.sh` again once
  (`upgrade.sh` alone does not touch Caddy's settings): it replaces a `Caddyfile` that is as it was installed, and beside
  one that was changed it leaves the new one, `Caddyfile.new`, and says which lines to copy.
- **The consoles take a 404 that the server did not write for a server that is away**: whoever is signed in stays so, and
  nothing is said to be deleted or missing that may still be there.

## Per i clienti

### Novità

- **«Torniamo subito» al posto di una pagina di errore.** Se per qualche istante il servizio non risponde, ad esempio
  durante un aggiornamento, chi apre la pagina legge un avviso chiaro, in italiano o in inglese, e la pagina si ricarica
  da sola appena il servizio torna. Chi gestisce il server la attiva una volta, con il nome, il logo e il colore dell'ente.
