### Before you upgrade

- **Migration 108: topics on groups, and who chooses a request's group.** It adds `teams.topics`, `team_settings.choice` (`visitor` for every organization, so nothing changes until someone chooses `auto`) and `handoff_proposals.team_id`, one more kind (`assigned`) to the history of a request's group, and an index. Additive: 1.0.55 runs on the changed schema. After going back to 1.0.55 the visitor chooses again; the topics, the setting and the history stay stored and hold again after the next upgrade. The 1.0.55 console shows an automatic assignment in a request's history as a move.

### New

- **Requests for a person can go to the right group by themselves.** On the groups page, **Who chooses the group**: the person who writes (the default, as in 1.0.55) or automatic, by topic (`PUT /v1/admin/team-settings` with `choice: "auto"`). The request goes to the group whose topics, name or sentence clearly fit what the visitor wrote; they read which one, and change it with one tap until someone answers. When no group clearly fits, or two do, the card asks, as before. Words are compared on the server with no model call; an assistant's own limit (`handoff.teamIds`) holds first. The same on the messaging channels, with numbered choices. In the public API: `handoff.auto` in the settings, `ask` on `POST /v1/conversations/{id}/handoff` with the 409 `handoff_ask` that carries the card, and `team` and `change` in the result and in `handoff.requested`. Clients that do not know them show the list of groups, as before.
- **Topics on a group.** Beside its sentence, a list of what it handles, one per line («identity card», «local taxes»), at most 100 of 60 characters (`topics` on `/v1/admin/teams`; a topic that names no subject is a 400 `team_topic`). None is needed. They also help the suggestion while the visitor chooses.
- **How many requests stayed where they were first sent.** Each group shows it for the last 7, 30 or 90 days (`requests` on `GET /v1/admin/teams?days=`), and a request's history says when it went to a group by itself, for which topic, and when the visitor changed it.

### Changed

- **The card marks a group as suggested only when it clearly fits.** One word of a group's sentence, or the model's choice alone, was enough in 1.0.55, and the mark was at times on the wrong group. Now nothing is marked unless one group clearly fits, by the rule the automatic choice uses; the groups some word points to are listed first, unmarked. With only a sentence on each group marks are rarer than before: add topics to get them back. The names on the card stand in the middle of their buttons.

## Per i clienti

### Prima di aggiornare

- **Nessuna azione necessaria.** Di base continua a scegliere l'ufficio chi scrive, come prima.

### Novità

- **Le richieste possono arrivare da sole all'ufficio giusto.** Nella pagina **Uffici**, **Chi sceglie l'ufficio** può passare da **Chi scrive** ad **Automatico, per argomento**: la richiesta di parlare con una persona va all'ufficio che riguarda chiaramente. Il cittadino legge a chi è andata e può cambiare ufficio con un tocco, finché nessuno ha risposto. Se non è chiaro, o gli uffici adatti sono due, l'assistente non tira a indovinare: chiede. Vale nella chat del sito e nei canali di messaggistica.
- **Gli argomenti di ogni ufficio.** Accanto alla frase che descrive l'ufficio si possono elencare gli argomenti di cui si occupa, uno per riga: «carta d'identità», «cambio di residenza», «TARI».
- **Quante richieste sono arrivate subito al posto giusto.** Per ogni ufficio la pagina mostra quante delle richieste arrivate per prime lì ci sono rimaste, negli ultimi 7, 30 o 90 giorni.

### Modifiche

- **«Consigliato» compare solo quando l'ufficio è chiaramente quello giusto.** Prima bastava una parola in comune e a volte il segno era sull'ufficio sbagliato. Ora, se non è chiaro, nessun ufficio è segnato e i più probabili sono in cima all'elenco. Aggiungere gli argomenti agli uffici rende il suggerimento più frequente. I nomi nell'elenco sono ora al centro del pulsante in altezza.
