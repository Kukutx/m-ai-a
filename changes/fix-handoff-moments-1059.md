### Fixes

- **What a visitor writes in the moment a person joins or leaves always has one reader.** A question sent as somebody takes the chat over is refused as in a person's chat (409 `human_mode`), and the widget and the channels pass it to that person; a message sent as the person hands the chat back is refused with 409 `assistant_mode`, and the assistant answers it. Before, either could be stored after the change and wait for a reader who had left.
- **A request moved to another group is not told as waiting once somebody there has joined.** The visitor reads the move only while the request is still as the move left it, and always before the person who joins.
- **Quality tests: only a whole number from 1 to 5 is a score.** A judge's reply with `4.5/10`, `-5` or `5%` counted as 4, 5 and 5; it now gives no score, and the key terms decide, as for any reply without one.

## Per i clienti

### Correzioni

- **Chi scrive mentre un operatore entra o esce riceve sempre risposta.** Una domanda inviata nel momento in cui un operatore prende in carico la conversazione arriva a lui; un messaggio inviato mentre la restituisce riceve risposta dall'assistente.
- **Una richiesta passata a un altro gruppo non torna «in attesa» se qualcuno ha già risposto.** Il visitatore legge il passaggio solo finché la richiesta è davvero in attesa.
- **Prove di qualità: conta solo un voto intero da 1 a 5.** Un voto scritto in altro modo, come «4,5/10» o «5%», non viene più letto come un voto buono: decidono le parole chiave della risposta attesa.
