### Fixes

- **On a messaging channel, what was kept for a person goes out as soon as they write, also when their message arrives while the server is already working on their chat.** After the reply window, a colleague's reply, or the line that a colleague has taken the request, waits for the person's next message. The window counts from the latest message read in the same step, for everything that step sends. A request to write again that has not gone yet is withdrawn. A message the provider delivers after its window still opens nothing.

## Per i clienti

### Correzioni

- **Su WhatsApp e sugli altri canali di messaggistica, chi riscrive dopo più di un giorno riceve subito ciò che lo aspettava**: la risposta di un operatore, o l'avviso che qualcuno ha preso in carico la richiesta. Vale anche quando il messaggio arriva mentre il server sta già lavorando su quella chat.
