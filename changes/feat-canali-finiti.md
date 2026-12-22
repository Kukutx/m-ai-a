### New

- **Messenger and Instagram channels.** Two adapters on the same interface as Telegram and WhatsApp, with what Meta's channels share in one place (`channels/adapters/meta.ts`): the `X-Hub-Signature-256` check and the verify-token handshake, text, quick replies (13 of 20 characters), postbacks, the typing sign, the 24-hour window, Meta's error codes. Instagram counts 1,000 bytes a text, and the core now splits texts to a byte limit as well as a character one (`maxTextBytes`). Connecting one needs only values in the console; [docs/channels.md](docs/channels.md) says where each is at Meta.
- **WhatsApp buttons, lists and typing.** Up to 3 options of 20 characters go as reply buttons; up to 10 of 24 as a list opened by a button labelled «Options» in the person's language; more or longer ones stay numbered lines, and a number typed picks only from numbered lines. While an answer is written the person sees «typing…» on their latest message (a setting, on by default; WhatsApp then shows that message as read).
- **A template asks the person to write again after the 24-hour window (WhatsApp).** With **Template that reopens the chat** set (empty by default: nothing changes until a name is set), a reply the person waits for that is kept after the window sends that approved template once per closed window, never to a person who wrote STOP or has been silent longer than `CHANNEL_KEPT_DAYS`; it is tried again when Meta answers that it cannot take it now (not after a call with no answer, as Meta may have sent it) and withdrawn if the person writes first. A button whose words are a stop word stops. Its quick-reply button releases the kept replies without asking the assistant anything. Meta bills each one; the Inbox lists it as `reopen`.
- **Photos and documents reach the person handling the chat.** With **Photos and documents to the person handling the chat** ticked in the channel's form (off by default), a photo or document sent while someone of the team handles the conversation is fetched from the provider (WhatsApp, Telegram, Messenger, Instagram; Meta's own file hosts only) and taken as a file sent from the website: the type read from the bytes, images without location and camera data, the same size and count limits. One line says what can be sent when a file cannot be taken. Words sent with a photo or file are always read (answered, or passed on), with one line that the attachment itself is not opened. WhatsApp's token goes only to the provider's own host: the saved address, and with Meta's API Meta's file hosts; a file elsewhere is not fetched. Migration `098_channel_media.sql` adds `channel_inbound.media`.
- **Waiting for a person, per channel.** **Waiting for a person** = `limit` (default, as before: the assistant's wait limit, then the office's contacts) or `queue`: the request stays in the Inbox until someone answers, also when the assistant passes the person on, and the person is told the answer comes in the chat.
- **A copy and erasure by chat command.** **Copy and erasure by chat command** (off by default, also for channels saved before; switched on per channel in the console): «esporta» / «export» sends the person's conversations in this chat, only since their thread began on this channel and of the last 30 days, the most recent within 16,000 bytes, at most **Copies a day per person** times in 24 hours (1); «cancella i miei dati» / «delete my data» asks first (a Yes counts within 10 minutes, while the question is still the chat's last one with options), then erases this chat's data as `DELETE /v1/admin/subjects/channel:<thread>` does, writes `subjects.erase` in the audit log in the same transaction and sends one last line. A keyed hash of the number and the time stay 8 days, no content (a record kept under a former key still counts while that key is in `SECRET_KEY_PREVIOUS`), so a second tap on Yes or the provider delivering an earlier message again brings nothing back, also while the erasure runs; a press that answers no option starts nothing. The operator's erasure (`DELETE /v1/admin/subjects/channel:<thread>`, the console's **Erase this person's data**) now does the same: it holds the number while it erases and keeps the hash, so a message delivered again no longer brings the person back. In a group chat the bot asks to write to it in a private chat. Migration `098_channel_media.sql` adds `channel_erasures`.
- **One person is one address at one provider.** Changing a channel's provider ends its threads (their conversations stay in the Inbox), and a WhatsApp change of number ends the old number's thread: someone later given the number, or a Telegram id with the same digits, starts afresh.

### Changed

- **Channel lines follow the assistant's form of address.** A channel's own lines are given in the assistant's form of address, as its answers are: in Italian, «Lei» when the assistant is formal. The default is unchanged.
- **An adapter is one file.** Optional members for typing against a message, taking buttons off, reopening a chat, fetching a file and telling a group chat apart; the settings every channel has are added to every adapter in one place.

### Fixes

- **Telegram buttons can no longer be pressed again after a tap.** Once one option is pressed, the message's buttons come off (`editMessageReplyMarkup`), so an old option cannot be pressed again.
- **A WhatsApp image's caption is no longer dropped.** It is read as the person's words.

## Per i clienti

### Novità

- **Canali Messenger e Instagram.** L'assistente risponde anche nei messaggi della Pagina Facebook e dell'account Instagram professionale; si collegano dalla console incollando i valori dell'app Meta.
- **Pulsanti e liste su WhatsApp.** Le scelte arrivano come pulsanti (fino a 3) o come lista da aprire (fino a 10); mentre l'assistente scrive compare «sta scrivendo…».
- **Un modello WhatsApp per riaprire la chat.** Se una risposta arriva dopo le 24 ore, il servizio può inviare una volta un modello approvato che invita la persona a scrivere; le risposte in attesa partono appena risponde. È spento finché non si indica il nome del modello; Meta addebita ogni invio.
- **Foto e documenti all'operatore.** Con **Foto e documenti alla persona che gestisce la chat** attivo (spento di serie), foto e documenti inviati dalla persona arrivano all'operatore che segue la conversazione, con gli stessi controlli dei file inviati dal sito. Il testo scritto con una foto riceve sempre risposta.
- **Attesa di un operatore senza limite di tempo.** Per ogni canale si può scegliere che la richiesta resti in coda finché un operatore risponde (prima scadeva dopo il tempo d'attesa dell'assistente, che resta il valore predefinito).
- **Copia e cancellazione dei dati dalla chat.** Se attivata nelle impostazioni del canale (spenta di serie), scrivendo «esporta» la persona riceve in chat la copia delle sue conversazioni in quella chat degli ultimi 30 giorni, una volta al giorno; con «cancella i miei dati», dopo una conferma, le sue conversazioni in quella chat e il suo contatto vengono cancellati. La cancellazione resta definitiva anche quando la fa un operatore dalla console: un messaggio che il servizio di messaggistica consegna di nuovo non fa ricomparire la persona.
- **Cambio di fornitore o di numero.** Se il canale passa a un altro fornitore, o una persona cambia numero su WhatsApp, chi scrive dopo riparte da zero e non vede le conversazioni di prima, che restano nella posta in arrivo.

### Modifiche

- **Il canale usa la forma di cortesia dell'assistente.** Se l'assistente dà del Lei, anche i messaggi del canale lo fanno.

### Correzioni

- **I pulsanti di Telegram non si possono più premere due volte.** Dopo la scelta, i pulsanti del messaggio spariscono.
