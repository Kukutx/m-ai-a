### New

- **Audit log: find a change by the name of what was changed.** The filter took only the ID of the object; it now takes part of its name too, as it is called now (assistants, sites, sources, playbooks, test sets, actions, MCP servers, people, API keys) or as it was sent with the change, so an object renamed or deleted since is found as well. The admin API has it as `q` on `GET /v1/admin/audit-log`; a search reads at most the 5,000 newest entries the other filters leave per request, so a page may be short while `nextCursor` goes on. The console goes on by itself for up to 20 requests, saying «Searching…»; then it says that only the most recent entries were searched and offers «Load more».

### Fixes

- **Audit log on a phone.** Each entry is shown as a short card, its parts named (action, what, by), with nothing past the edge of the screen, also with larger text.
- **User menu: no «Default».** The organization a new installation makes for itself is named «Default»; the menu showed «Owner · Default» under every name. It now shows the organization only once it has a name of its own, or when there are other organizations beside it. `GET /v1/admin/me` says so with `tenantNameFromSetup`. Until then the console's e-mails (invitations, password links, sign-in notices) and the name authenticator apps list say the console's name (its brand, else the product's) instead of «Default».

## Per i clienti

### Novità

- **Registro delle attività: ricerca per nome.** Il filtro accettava solo l'identificativo di ciò che è stato modificato; ora basta una parte del nome, come si chiama oggi o come si chiamava al momento della modifica, quindi si trovano anche gli oggetti rinominati o eliminati. Se tra le voci più recenti non trova nulla, lo dice e propone «Carica altri» per cercare più indietro.

### Correzioni

- **Registro delle attività sul telefono.** Ogni voce si legge come una scheda con le sue parti indicate (azione, oggetto, autore) e niente esce dallo schermo, anche con il testo grande.
- **Menu dell'utente senza «Default».** Sotto il nome compariva «Proprietario · Default», il nome provvisorio che l'installazione dà alla prima organizzazione; ora l'organizzazione compare solo quando ha un nome suo, o quando ce ne sono altre. Fino ad allora anche le e-mail della console (inviti, link per la password, avvisi di accesso) e il nome nelle app di autenticazione riportano il nome della console invece di «Default».
