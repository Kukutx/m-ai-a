### Before you upgrade

- **Going back to 1.0.55 offers every group again.** No migration: the choice of groups is a new field in the assistant's handoff settings (`handoff.teamIds`), and assistants saved before read as «every group». 1.0.55 ignores the field, so after going back an assistant limited to some groups offers all of them. The choice is there again after the next upgrade, except for an assistant saved in the console on 1.0.55 meanwhile (each save sends all its settings): choose its groups again.

### New

- **An assistant can offer only some groups.** `handoff.teamIds` on `/v1/admin/assistants`: `null` (the default) offers every group, those added later too; a list, only those; an empty list, none, and requests go to the general queue. The limit holds in the widget, on every messaging channel, for the group the visitor's words or the model suggest, and for a group id sent by hand to the public API (409 `team_not_offered`, nothing recorded). An open request whose group is no longer offered stays in that group, and a person can still transfer a request to any group. A deleted group leaves the lists that hold it, as a new version of the assistant; with none left the assistant offers none, never all of them. An id that is no group of the organization is a 400 with `reason: "unknown_team"`; one already saved that has since gone is left out when the settings are saved again. Deleting a group says that an assistant that offers only that one will offer none.

### Changed

- **A request moved to a group where nobody can answer now says when that group is back.** The visitor read where the request went and the group's contacts, not when to expect an answer. The line now also says when that group is back, by its own hours, also for a request a person had already taken, in the conversation's language, in the widget and on the messaging channels, which now send the group's contacts too. On a channel with a reply window, a line that waits for the person's next message is written again as it goes out, so what it says still holds, and is left out once they no longer wait. The move's `conversation.updated` event carries the line as `handoffTransfer.message` and `lang`; a widget page loaded before the upgrade keeps showing the line it knew.

### Fixes

- **After a site is given another assistant, conversations already open follow it at once.** A request for a person, a contact left with the form, a message to the person who answers and an uploaded file still went by the assistant the conversation started with: whether a person can be asked for, the contacts, the limit on the wait, the files accepted and its other settings. They now go by the assistant the site has now, as the answers do. The conversation keeps the assistant it started with in the Inbox, the statistics and the webhooks; `handoff.requested` names that one also for a request made in an answer or on a channel.

## Per i clienti

### Novità

- **Ogni assistente può proporre solo alcuni uffici.** Di base li propone tutti, come prima. Per un assistente dedicato a un tema, per esempio il turismo, si possono scegliere i soli uffici che lo riguardano: vale nella chat del sito e nei canali di messaggistica. Le richieste già aperte restano nel loro ufficio e un operatore può sempre trasferirle a qualsiasi ufficio.

### Modifiche

- **Chi viene passato a un ufficio chiuso legge quando riprende.** Se una richiesta viene trasferita a un ufficio dove in quel momento non c'è nessuno disponibile, il cittadino legge anche quando quell'ufficio riprende il servizio, secondo i suoi orari, oltre ai contatti già mostrati.

### Correzioni

- **Se si cambia l'assistente di un sito, anche le conversazioni già aperte seguono subito quello nuovo.** Chi chiede una persona, lascia un contatto o invia un file trova i contatti, i tempi di attesa e le altre impostazioni del nuovo assistente.
