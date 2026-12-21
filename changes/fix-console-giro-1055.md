### Fixes

- **New playbook and verified answers: examples that read as examples.** The placeholders of «New playbook» showed a refund of an order, with function names, and the verified answers' question a password reset, in grey close to a typed value; they now start with «e.g.» and use a neutral example (booking an appointment).
- **Audit log: every action in words.** Quick replies, the name people see, channel checks, messages to send, the check before going live, the console look, the sign-in page, vendor details and the organization's changes showed their code (`saved-replies.create`, `public-name.upsert`). Each now has a name, an action the console does not know yet reads «Other change» (its code stays in the technical details), and the details dialog is titled with the name. The «What» column shows the object's current name (assistants, sites, sources, playbooks, test sets, people…), else the name sent with the change, else its kind; the ID is in the details only. A unit test checks that every action the server can write has a name.
- **New playbook: the code name made from the title.** The form starts with the title; the code name the assistant uses is made from it (a number is added when it is taken) and sits under «Advanced settings», where a conflict on it is shown. The list shows «3 steps» instead of the code name and «3 lines».
- **Dialog titles take at most two lines.** A long name or a visitor's question as a dialog's title filled half of a phone's screen; titles and the new line under them (the name a dialog is about) now stop at two lines, the whole text on hover. A confirmation's question is still shown whole.

## Per i clienti

### Correzioni

- **Nuova procedura e risposte verificate: esempi riconoscibili.** I testi di esempio nei campi parlavano di rimborsi di ordini e di password; ora iniziano con «es.» e usano un esempio neutro (la prenotazione di un appuntamento).
- **Registro delle attività: ogni azione a parole.** Risposte rapide, nome visibile alle persone, verifiche dei canali, messaggi in uscita, verifica prima della pubblicazione, aspetto della console, pagina di accesso e dati del fornitore mostravano un codice tecnico; ora hanno un nome, e un'azione nuova si legge «Altra modifica». La colonna «Oggetto» mostra il nome attuale di ciò che è stato modificato, o il suo tipo; l'identificativo resta nei dettagli.
- **Nuova procedura: nome tecnico creato dal titolo.** Il modulo parte dal titolo; il nome tecnico si crea da solo ed è in «Impostazioni avanzate». L'elenco mostra «3 passaggi».
- **Titoli delle finestre su due righe al massimo.** Un nome lungo o la domanda di un visitatore occupavano metà dello schermo del telefono; ora il titolo si ferma a due righe (il testo intero passando sopra con il mouse). Le domande di conferma restano intere.
