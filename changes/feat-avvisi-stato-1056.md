### New

- **Administrators see who gets notifications of requests.** In **Team and sign-in** each person who may answer and has signed in has a line, alerts with the console closed on or off, and nothing of the computers themselves; a computer where what was sent never arrived counts as off. In the API, `alertsOn` in `GET /v1/admin/users`; owners, admins and the organization's admin keys only, never through support access.
- **The Overview says when a request would reach nobody.** **Needs attention** has a line while a request for a person made now, within the operator hours, would reach nobody with the console closed: no computer that gets alerts, no webhook for `handoff.requested`, no e-mail to the office or as a reminder, or a mail server that does not work (`attention.nobodyAlerted` in `GET /v1/admin/overview`, for the same people). Both are left out with `WEB_PUSH=false`.

## Per i clienti

### Novità

- **In Utenti e accesso vedi chi riceve gli avvisi delle richieste.** Per ogni persona che può rispondere leggi se gli avvisi con la console chiusa sono attivi. Lo vedono solo Proprietario e Amministratore.
- **La Panoramica segnala quando una richiesta non arriverebbe a nessuno.** In **Da controllare** compare una riga se, nell'orario degli operatori, i visitatori possono chiedere un operatore ma, con la console chiusa, nessuno lo saprebbe: né dalle notifiche, né da un'e-mail, né da un helpdesk collegato.
