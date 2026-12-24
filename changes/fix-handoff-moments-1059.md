### Fixes

- **What a visitor writes in the moment a person joins or leaves always has one reader.** A question sent as somebody takes the chat over is refused as in a person's chat (409 `human_mode`), and the widget and the channels pass it to that person; a message sent as the person hands the chat back is refused with 409 `assistant_mode`, and the assistant answers it. Before, either could be stored after the change and wait for a reader who had left.

## Per i clienti

### Correzioni

- **Chi scrive mentre un operatore entra o esce riceve sempre risposta.** Una domanda inviata nel momento in cui un operatore prende in carico la conversazione arriva a lui; un messaggio inviato mentre la restituisce riceve risposta dall'assistente.
