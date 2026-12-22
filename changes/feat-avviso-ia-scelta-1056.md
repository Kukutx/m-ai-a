### New

- **Widgets: choose where the AI notice shows.** *Widget → Texts for visitors → AI notice* (`theme.aiNotice`): **At the start of the conversation** (`start`), once, under the greeting, or as the first line of a chat that opens on a conversation, and nothing under the input box; **Always, under the input box** (`always`); **Not shown** (`off`), the default of a new widget: a small "AI" tag stands beside the assistant's name at the top of the chat instead, before the first answer too, and no setting or text removes it; it leaves only while a person answers. The preview beside the form follows the choice. Widgets saved before 1.0.56 keep the notice under the input box; over the API, a theme sent without `aiNotice` keeps the widget's. The check before publication reads the words of a notice, and asks for its translations, only where the widget shows it; the assistant's form counts the texts missing in a language by the same rule. The "AI" tag under each answer and the line shown while a person answers are as before.

### Changed

- **An AI notice the product wrote is short**, from the start, in the widget's 13 languages: «AI can make mistakes», with the privacy notice link after it under the input box (on a narrow screen the longer languages take a second line); a press shows the whole text. So for the widget's own notice, and for a new assistant's or a template's saved unchanged (new in the public config: `stockNotices`). The public services template's Italian notice keeps its caution in the short line too: «L'IA può sbagliare. Non inserire dati personali.» A notice you wrote is shown word for word, also one the page gives (`strings.disclaimerDefault`).
- **The privacy notice is in the chat's menu**, so that it can be reached at every moment, wherever the AI notice shows.

### Fixes

- **No stray dot in the footer.** Where the short notice and the privacy notice link did not fit on one line, the «·» between them stood alone at the end of the first.

## Per i clienti

### Novità

- **L'avviso sull'IA: si sceglie dove mostrarlo.** In *Widget → Modifica → Testi per i visitatori*, **Avviso sull'IA** ha tre scelte: **All'inizio della conversazione**, una volta, sotto il messaggio di benvenuto; **Sempre, in fondo alla chat**, sotto la casella di testo; **Non mostrato**. Un widget nuovo non lo mostra: al suo posto c'è la sigla «IA» accanto al nome dell'assistente, in alto nella chat, visibile da subito e tolta solo mentre risponde un operatore. L'anteprima accanto ai campi segue la scelta. I widget che avete già continuano a mostrarlo sotto la casella di testo. La sigla «IA» sotto le risposte resta sempre.

### Modifiche

- **L'avviso predefinito è più breve.** «L'IA può sbagliare»: un tocco mostra il testo completo. Quello del modello «Servizi pubblici», se non lo avete cambiato, diventa «L'IA può sbagliare. Non inserire dati personali.». Un avviso scritto da voi resta com'è, parola per parola.
- **L'informativa privacy è sempre nel menu della chat** (⋯), ovunque sia l'avviso sull'IA.

### Correzioni

- **Niente più «·» isolato in fondo alla chat.** Quando l'avviso e il link all'informativa non stavano su una riga, il punto tra i due restava da solo.
