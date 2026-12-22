### Before you upgrade

- **Going back to 1.0.55 offers every group again.** No migration: the choice of groups is a new field in the assistant's handoff settings (`handoff.teamIds`), and assistants saved before read as «every group». 1.0.55 ignores the field, so after going back an assistant limited to some groups offers all of them. The choice is there again after the next upgrade, except for an assistant saved in the console on 1.0.55 meanwhile (each save sends all its settings): choose its groups again.

### New

- **An assistant can offer only some groups.** `handoff.teamIds` on `/v1/admin/assistants`: `null` (the default) offers every group, those added later too; a list, only those; an empty list, none, and requests go to the general queue. The limit holds in the widget, on every messaging channel, for the group the visitor's words or the model suggest, and for a group id sent by hand to the public API (409 `team_not_offered`, nothing recorded). An open request whose group is no longer offered stays in that group, and a person can still transfer a request to any group. A deleted group leaves the lists that hold it, as a new version of the assistant; with none left the assistant offers none, never all of them. An id that is no group of the organization is a 400 with `reason: "unknown_team"`.

### Changed

- **A request moved to a group where nobody can answer now says when that group is back.** The visitor read where the request went and the group's contacts, not when to expect an answer. The line now also says when that group is back, by its own hours, also for a request a person had already taken, in the conversation's language, in the widget and on the messaging channels, which now send the group's contacts too. The move's `conversation.updated` event carries the line as `handoffTransfer.message` and `lang`; a widget page loaded before the upgrade keeps showing the line it knew.

## Per i clienti

### Novità

- **Ogni assistente può proporre solo alcuni uffici.** Di base li propone tutti, come prima. Per un assistente dedicato a un tema, per esempio il turismo, si possono scegliere i soli uffici che lo riguardano: vale nella chat del sito e nei canali di messaggistica. Le richieste già aperte restano nel loro ufficio e un operatore può sempre trasferirle a qualsiasi ufficio.

### Modifiche

- **Chi viene passato a un ufficio chiuso legge quando riprende.** Se una richiesta viene trasferita a un ufficio dove in quel momento non c'è nessuno disponibile, il cittadino legge anche quando quell'ufficio riprende il servizio, secondo i suoi orari, oltre ai contatti già mostrati.
