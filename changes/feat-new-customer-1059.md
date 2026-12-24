### Before you upgrade

- **Migration 110 adds one table and keeps the word for groups.** `tenant_owner_invitations` holds how the invitation of a
  new customer's first owner stands. An organization that has groups and never chose their word keeps «Groups», now saved
  as if chosen. Going back to 1.0.58: customers and invitations already made stay and their links work; the older console
  does not show how an invitation stands, and a public body without groups reads «Groups» again.

### New

- **New customer in the provider's console.** The organisation's name and kind, its first owner, how it is looked after:
  the owner gets an invitation by e-mail, in the language chosen, and no admin key is made or shown. The customer's page
  says whether the invitation was accepted, expired or not sent, and sends it again or to the right address; the older link
  stops at once. A correction of the address ends what was started for the old one. Without e-mail on the server, the link
  is shown once to hand over.
- **`POST /v1/platform/tenants` with `owner`.** Invites the first owner instead of answering an admin key; with
  `requestKey`, a request sent twice makes one customer. Also `sector` and `management`, for both ways.
  `POST /v1/platform/tenants/{id}/owner-invitation` invites again. Without `owner` everything works as before; the answer
  gains `sameName`.

### Changed

- **Offices or groups, by the kind of organization.** A public body without groups reads «Offices» and any other
  organization «Groups», without anybody choosing; the word is fixed with the first group and can still be changed beside the
  list. The empty page says what an office is for, with an example.

## Per i clienti

### Novità

- **Nuovo cliente dalla console del fornitore.** Il primo proprietario riceve un invito via e-mail: imposta la password,
  collega l'app di autenticazione e trova i primi passi nella console della sua organizzazione. Nessuna chiave da
  consegnare.

### Modifiche

- **«Uffici» per gli enti pubblici, senza doverlo scegliere.** Finché non ci sono gruppi, la console usa la parola adatta al
  tipo di organizzazione. Chi ha già dei gruppi continua a leggere la parola di prima.
