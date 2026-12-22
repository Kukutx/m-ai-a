### New

- **Widgets: choose where the AI notice shows.** *Widget → Texts for visitors → AI notice* (`theme.aiNotice`): **At the start of the conversation** (`start`), once, one line under the greeting, or the first line of a chat that opens on a conversation, and nothing under the input box; **Always, under the input box** (`always`); **Not shown** (`off`). A new widget has `start`; widgets saved before 1.0.56 keep the notice under the input box. No preset, template or upgrade sets `off`: whoever chooses it reads that visitors must still be told that they are talking to an AI, and the check before publication warns, without blocking, when the greeting does not say so in a language the widget shows. The "AI" tag under each answer and the line shown while a person answers are as before.

### Changed

- **An AI notice the product wrote is one short line**, from the start, in the widget's 13 languages: «AI can make mistakes», with the privacy notice link beside it under the input box; a press shows the whole text. So for the widget's own notice, and for a new assistant's or a template's saved unchanged (new in the public config: `stockNotices`). The public services template's Italian notice keeps its caution in the short line too: «L'IA può sbagliare. Non inserire dati personali.» A notice you wrote is shown word for word.
- **The privacy notice is in the chat's menu**, so that it can be reached at every moment, wherever the AI notice shows.

### Fixes

- **No stray dot in the footer.** Where the short notice and the privacy notice link did not fit on one line, the «·» between them stood alone at the end of the first.

## Per i clienti

### Novità

- **L'avviso sull'IA: si sceglie dove mostrarlo.** In *Widget → Modifica → Testi per i visitatori*, **Avviso sull'IA** ha tre scelte: **All'inizio della conversazione**, una volta, in una riga sotto il messaggio di benvenuto; **Sempre, sotto la casella di testo**; **Non mostrato**. Un widget nuovo lo mostra all'inizio della conversazione; i widget che avete già continuano a mostrarlo sotto la casella di testo. Se lo togliete, i visitatori devono comunque sapere che parlano con un'IA: basta dirlo nel messaggio di benvenuto, e la verifica prima della pubblicazione segnala se manca. La dicitura «IA» accanto alle risposte resta sempre.

### Modifiche

- **L'avviso predefinito è più breve.** È una riga, «L'IA può sbagliare»; un tocco mostra il testo completo. Quello del modello «Servizi pubblici», se non lo avete cambiato, diventa «L'IA può sbagliare. Non inserire dati personali.». Un avviso scritto da voi resta com'è, parola per parola.
- **L'informativa privacy è sempre nel menu della chat** (⋯), ovunque sia l'avviso sull'IA.

### Correzioni

- **Niente più «·» isolato in fondo alla chat.** Quando l'avviso e il link all'informativa non stavano su una riga, il punto tra i due restava da solo.
