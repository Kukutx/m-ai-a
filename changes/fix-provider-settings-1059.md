### Before you upgrade

- **The installation's language and nightly update follow `PLATFORM_API`.** With `PLATFORM_API=on` and no
  `PLATFORM_ADMIN_TOKEN` they are now the platform operator's: the organization's *Settings* show them without letting
  anyone change them, and a nightly update turned on there does not run. The operator updates the server, or sets
  `PLATFORM_API=off` where there is none. A language chosen there stays and comes before `DEFAULT_LANGUAGE`: choose it
  before you upgrade. To change it later, on an installation of one organization, start the server once with
  `PLATFORM_API=off`.
- **With `PLATFORM_API=off` they are the organization's, also while `PLATFORM_ADMIN_TOKEN` is set.** On an installation
  of one organization its owners and admins set both, and a nightly update already turned on runs. Turn it off before you
  upgrade if the server is not to update by itself: `NIGHT_UPDATE=false`.

### Changed

- **`SUPPORT_GRANT_MAX_HOURS` holds for the first grant of support access too**, not only for its extensions. Where
  `SUPPORT_GRANT_HOURS` is the longer of the two, the maximum counts, and a request already waiting is approved for no
  longer than that; one already approved keeps its hours. The API's `rules` and the console show the hours that apply.
- **Settings, Updates says which version the nightly update makes wait, and until when.** A version is installed at night
  after `NIGHT_UPDATE_MIN_AGE_DAYS`, and a newer one published meanwhile starts the wait again. API: `night.waiting` of
  `GET /v1/admin/settings/updates`.
- **API: `total` of a completed quality run counts the questions still there**, as its results do.

### Fixes

- **A question deleted while a quality test runs no longer stops the run**: it is left out, and the run ends with the
  others.
- **When questions are deleted, the result of a completed quality test is worked out on the questions left**, the same in
  the list, in the run's window and in the readiness check. A run whose questions are all gone says so, and the readiness
  check asks for a new one.
- **The e-mails of the commands `updates` and `console-access` are in the language chosen in the console**, no longer in
  the configured one. When the database cannot be read, the configured one is used.
- **Support access: more time approved reaches the session already open**, never past the operator's own sign-in. The
  banner says the new time when the operator comes back to the page.

## Per i clienti

### Prima di aggiornare

- **Se il server è gestito da un operatore della piattaforma, la lingua dell'installazione e l'aggiornamento automatico di notte li decide l'operatore.** Un aggiornamento di notte attivato da voi può quindi non partire più: in *Impostazioni, Aggiornamenti* si vede chi aggiorna il server. Scegliete la lingua prima di aggiornare: dopo, la cambia solo chi gestisce il server.
- **Se il server non ha un operatore della piattaforma, lingua e aggiornamento di notte li decidono i vostri proprietari e amministratori.** Un aggiornamento di notte già attivato può ripartire: controllatelo in *Impostazioni, Aggiornamenti*.

### Modifiche

- **Impostazioni, Aggiornamenti: la pagina indica quale versione aspetta e da quando il server la installa di notte.** Se prima ne esce una più nuova, l'attesa ricomincia.
- **Accesso di supporto: la durata massima vale anche per la prima autorizzazione**, non solo per le proroghe.

### Correzioni

- **Test di qualità: eliminare una domanda durante un test non lo interrompe più.** Se si eliminano domande dopo, il risultato si calcola su quelle rimaste, uguale in ogni pagina.
- **Le e-mail sugli aggiornamenti di notte sono nella lingua scelta nella console.**
- **Accesso di supporto: una proroga approvata vale subito anche per la sessione già aperta.**
