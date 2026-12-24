### New

- **A colleague's reply becomes a verified answer.** Under a reply a person of the team wrote, **Use as verified answer**
  (Inbox and Conversations, both consoles) opens the window of «Correct this answer» with the question it answers and the
  reply filled in. It is for the roles that can change the knowledge. Nothing is saved without a person: the window asks to
  take out names and what concerns one person only. Phone numbers, e-mail addresses, tax codes, IBANs and card numbers come
  hidden, and an answer that still has one of those marks is not saved. A question that has a verified answer already opens
  on that one, the colleague's one press away. The reply then says «Answer written on…» to everyone who reads the
  conversation.
- **API:** `GET /v1/admin/conversations/{id}/messages/{messageId}/answer` gives a colleague's reply and its question, masked
  (`{ question, answer, hidden }`); it needs `conversations:read` and `knowledge:write`. `corrections` of a conversation's
  messages names colleagues' replies too. No migration.

## Per i clienti

### Novità

- **La risposta di un collega può diventare una risposta verificata.** Sotto il messaggio, in **Richieste all'operatore** e in
  **Conversazioni**, c'è **Usa come risposta verificata**: domanda e risposta sono già compilate, tu controlli e salvi. Da quel momento
  l'assistente la dà a chi fa la stessa domanda. Telefoni, e-mail e codici fiscali arrivano oscurati; i nomi vanno tolti a
  mano prima di salvare. Il pulsante compare a chi può modificare i contenuti.
