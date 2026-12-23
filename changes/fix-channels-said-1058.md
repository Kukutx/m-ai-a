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

## Per i clienti

### Correzioni

- **Canali di messaggistica:** chi scrive sa sempre che cosa l'assistente ha già fatto per lui, per esempio una
  prenotazione, anche se la risposta si interrompe o se nel frattempo un collega prende in carico la conversazione.
- **Richieste a un operatore:** il riepilogo, la trascrizione inviata agli altri sistemi e la bozza di risposta riportano
  anche ciò che l'assistente aveva già fatto in una risposta interrotta, così non viene rifatto.
