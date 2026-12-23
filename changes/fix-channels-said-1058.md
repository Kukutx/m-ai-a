### Fixes

- **Channels: a person is always told what the assistant already did for them.** When an answer broke off after an action
  (a booking, say), the line about it could lack «Already done: …»: a server restarted at the wrong moment, a colleague who
  took the chat over while the action ran, a channel switched off without a notice. Now the steps done, and those that may
  have been, are always said, once. An answer cut off by a colleague is still not sent: only that line goes.
- **What an answer that broke off had done is no longer missing for those who read the chat.** The person's copy
  («export») has the line that said it; so has the transcript of the `handoff.requested` webhook; the summary for the team
  and the reply drafted in the Inbox know of it. The unfinished words are in none of them.
- **Channels: chats with nothing to do no longer take work every minute.** The check that runs every minute looked again
  at every chat ever written to. Now it leaves out those where all is said, also when a question about erasing the data
  waits for the person's next message. No setting and no migration.
- **Channels: a photo sent a moment before its question is no longer asked for the question.** The line about a photo, a
  voice note or a file without words now waits as long as written words do (2 seconds after the last one, 6 at most) and
  looks at what came meanwhile: with a question it says «I'm answering what you wrote». Also for a photo sent while an
  answer is being written. Nothing waits while a person of the team has the chat or the channel is off.

## Per i clienti

### Correzioni

- **Canali di messaggistica:** chi scrive sa sempre che cosa l'assistente ha già fatto per lui, per esempio una
  prenotazione, anche se la risposta si interrompe o se nel frattempo un collega prende in carico la conversazione.
- **Richieste a un operatore:** il riepilogo, la trascrizione inviata agli altri sistemi e la bozza di risposta riportano
  anche ciò che l'assistente aveva già fatto in una risposta interrotta, così non viene rifatto.
- **Canali di messaggistica:** chi manda una foto e subito dopo la domanda non si sente più chiedere di scrivere la
  domanda: riceve solo la risposta, con l'avviso che la foto non può essere aperta.
