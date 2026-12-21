### Fixes

- **New playbook and verified answers: examples that read as examples.** The placeholders of «New playbook» showed a refund of an order, with function names, and the verified answers' question a password reset, in grey close to a typed value; they now start with «e.g.» and use a neutral example (booking an appointment).
- **Audit log: every action in words.** Quick replies, the name people see, channel checks, messages to send, the check before going live, the console look, the sign-in page, vendor details and the organization's changes showed their code (`saved-replies.create`, `public-name.upsert`). Each now has a name, an action the console does not know yet reads «Other change» (its code stays in the technical details), and the details dialog is titled with the name. The «What» column shows the object's current name (assistants, sites, sources, playbooks, test sets, people…), else the name sent with the change, else its kind; the ID is in the details only. A unit test checks that every action the server can write has a name.

## Per i clienti

### Correzioni

- **Nuova procedura e risposte verificate: esempi riconoscibili.** I testi di esempio nei campi parlavano di rimborsi di ordini e di password; ora iniziano con «es.» e usano un esempio neutro (la prenotazione di un appuntamento).
- **Registro delle attività: ogni azione a parole.** Risposte rapide, nome visibile alle persone, verifiche dei canali, messaggi in uscita, verifica prima della pubblicazione, aspetto della console, pagina di accesso e dati del fornitore mostravano un codice tecnico; ora hanno un nome, e un'azione nuova si legge «Altra modifica». La colonna «Oggetto» mostra il nome attuale di ciò che è stato modificato, o il suo tipo; l'identificativo resta nei dettagli.
