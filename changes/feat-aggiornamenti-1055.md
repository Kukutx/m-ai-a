### New

- **A newer version is shown on the Overview.** The server asks the product's public releases at most once a day for the whole installation (`UPDATE_CHECK`, default on; `UPDATE_CHECK_URL`, `UPDATE_NOTES_URL`), sending nothing but a `User-Agent` with its version; the answer, or the failure, is kept for the day in `instance_settings` (`update-check`) and a failure is never shown. Owners and admins then see «È disponibile la versione …» on the Overview, with the notes for customers of the versions in between («Prima di aggiornare» included) and the command that updates this installation (`UPDATE_COMMAND`, `{version}` replaced; `deploy/single-server`'s `install.sh` and `upgrade.sh` write their own `upgrade.sh` into `.env`). Installations with several organisations, or with the platform API on, tell no organisation. API: `GET /v1/admin/settings/updates`.

## Per i clienti

### Novità

- **Nuova versione disponibile.** Quando esce una versione più nuova, la **Panoramica** di proprietari e amministratori lo dice in cima, con le note delle versioni uscite nel frattempo (**Che cosa cambia**) e il comando con cui chi gestisce il server lo aggiorna. Il server controlla al massimo una volta al giorno e invia solo il numero della sua versione.
