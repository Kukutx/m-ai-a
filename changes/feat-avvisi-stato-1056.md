### New

- **Administrators see who gets notifications of requests.** In **Team and sign-in** each person who may answer has a line: alerts on, with the date of the last computer added, or alerts off. No names of devices. In the API, `alerts` (`on`, `lastComputerAt`) in `GET /v1/admin/users`; owners, admins and the organization's admin keys only, never through support access.
- **The Overview says when a request would alert nobody.** **Needs attention** has a line while visitors may ask for a person and nobody who may answer has alerts on (`attention.nobodyAlerted` in `GET /v1/admin/overview`, for the same people). Both are left out with `WEB_PUSH=false`.

## Per i clienti

### Novità

- **In Utenti e accesso vedi chi riceve gli avvisi delle richieste.** Per ogni persona che può rispondere leggi «Avvisi attivi», con la data dell'ultimo computer aggiunto, oppure «Avvisi non attivi». Lo vedono solo Proprietario e Amministratore.
- **La Panoramica segnala quando nessuno ha gli avvisi attivi.** In **Da controllare** compare una riga se i visitatori possono chiedere un operatore ma, a console chiusa, nessun computer avviserebbe di una richiesta.
