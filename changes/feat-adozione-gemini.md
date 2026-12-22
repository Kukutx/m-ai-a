### Fixes

- **The form of address reaches the answers.** An assistant set to address visitors formally (Lei, Sie, vous, usted, 您) or informally (tu, du, tú, 你) changed only the built-in texts, the take-over greeting and the drafts: the model's own answers kept whatever form it chose. The system prompt now carries one rule for it; an assistant left on the usual form gets the same prompt as before.
- **Masked details translated by the model are caught in more languages.** A tool argument that holds a masked detail as the model translated it into German, French, Spanish or Chinese ("[Telefonnummer]", "[numéro de téléphone]", "[correo electrónico]", "[电子邮件]") is refused like the English and Italian names, instead of reaching the action as a value.
- **A JSON Web Token in another server's answer is hidden in the logs**, also when no field name comes before it.
- **New console: a gateway's error page in plain words.** A 502 or 503 from a proxy in front of the server reads «The server cannot be reached», a 504 «The server did not answer in time», instead of «error 502». The server's own errors keep their words.
- **New console: words for more refusals.** Answer languages listed twice or none, a language code with a region, too many languages, an image path not on this server, an unknown theme, a tool listed twice, a variable other than {operator} in the take-over greeting, a custom font without font names, and a channel switched on before it is connected or complete now say what to change, in Italian and English.

## Per i clienti

### Correzioni

- **La forma di cortesia vale anche per le risposte.** Un assistente impostato sul «Lei» (o sul «tu») ora risponde in quella forma anche nelle risposte scritte dall'IA, non solo nei testi predefiniti, nel saluto dell'operatore e nelle bozze.
- **Dati personali oscurati riconosciuti in più lingue.** Se l'IA traduce in tedesco, francese, spagnolo o cinese un dato oscurato (per esempio «[Telefonnummer]»), l'azione non parte con quel testo al posto del dato vero, come già succedeva in italiano e in inglese.
- **Nuova console: messaggi più chiari.** Quando il server non è raggiungibile o non risponde in tempo, e quando un valore di un modulo non è accettato (lingue ripetute, codice lingua, percorso di un'immagine, tema, carattere personalizzato, canale non collegato), la console dice cosa fare invece di mostrare un errore generico.
