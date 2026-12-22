### Changed

- **A `SECRET_KEY` rotation keeps channel erasures.** A channel person's erasure record (1.0.55, a keyed hash kept 8 days) matches only while the key that wrote it is `SECRET_KEY` or listed in `SECRET_KEY_PREVIOUS`. `rotateSecrets` now counts the records of the last 8 days and, when there are some, prints the date until which to keep `SECRET_KEY_PREVIOUS` (the newest record's end, in UTC) instead of saying to remove it once sessions have expired. [Rotating `SECRET_KEY`](docs/operations.md#rotating-secret_key), the configuration table and the config comment say the same. The leaked-key entry of [incident response](docs/incident-response.md) names the trade-off of removing it at once. No secret is printed.

## Per i clienti

### Correzioni

- Dopo un cambio della chiave segreta del server, chi ha chiesto da un canale di messaggistica la cancellazione dei propri dati resta cancellato: la procedura indica fino a quando tenere la chiave precedente.
