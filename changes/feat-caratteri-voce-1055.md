### New

- **Larger text chosen by the visitor (A+).** The chat's menu (⋯) has **Text size** with **Normal**, **Large** and **Extra large**: every view of the chat (messages, forms, Home and Help, the composer) grows by 15% or 30% on top of the widget's own **Text size** and the visitor's browser setting, while the header's title and the launcher keep their size. The choice is kept for the visitor on that site, as the language is. The options are radio items of the menu, reached and chosen by keyboard and named for screen readers. [Theming](docs/theming.md#larger-text-chosen-by-the-visitor).
- **Answers read aloud.** Each answer gets a speaker button beside **Copy**: it reads the answer with a voice of the visitor's own device (the browser's speech synthesis, only voices that run on the device, so the text goes to no service), in the conversation's language, and becomes **Stop reading** while it reads. Sources, buttons and icons are not read; closing the chat or reading another answer stops it. A browser without such a voice shows no button.
- **Both are settings of the widget, on to begin with for the Institutional style.** **Widgets → Messages → Reading aids**: **Larger text (A+)** and **Read answers aloud**; for a widget that never saved them they follow the style (on for Institutional, off for the others) and the API's `features.largerText` and `features.readAloud` say the value in use. The public configuration carries each only while it is on. Their code is a file of its own, `access.<hash>.js` (about 8 KB, 3.4 KB compressed), loaded from the widget's address only by a widget that offers one of them; the chat's file grows by about 0.3 KB compressed. [Security](docs/security.md).

## Per i clienti

### Novità

- **Testo più grande nella chat.** Dal menu della chat (⋯) il visitatore sceglie **Dimensione del testo**: **Normale**, **Grande** o **Molto grande**; la scelta resta per le visite successive sullo stesso sito.
- **Risposte lette ad alta voce.** Accanto a **Copia** ogni risposta ha un pulsante che la legge con una voce del dispositivo del visitatore, senza inviare il testo a servizi esterni; lo stesso pulsante interrompe la lettura.
- **Si attivano nelle impostazioni del widget.** **Widget → Messaggi → Aiuti alla lettura**: attivi in partenza con lo stile Istituzionale, disattivati con gli altri stili finché non si scelgono.
