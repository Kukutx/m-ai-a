### Changed

- **A request moved to a group nobody of which can answer now tells the visitor so.** With the line that it was passed on come that group's page, phone and e-mail (the assistant's where it has none) and, when the widget has it on, the leave-a-contact form, as for a request made while nobody can answer; a contact left there goes to the new group. API: on the `conversation.updated` event of a move, `handoffTransfer` also carries `available: false`, `opensAt`, `url` and `contacts` while nobody of the new group can answer.

## Per i clienti

### Modifiche

- **Richiesta passata a un ufficio dove ora non c'è nessuno.** Oltre alla riga che dice a chi è stata passata la richiesta, chi scrive vede i recapiti di quell'ufficio e, se attivo, il modulo per lasciare un recapito.
