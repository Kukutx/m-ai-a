### Before you upgrade

- **Migration 106** adds the table `message_languages` (one row per answer with a language of its own: the language it is written in, filled when the answer is saved; answers saved before have none and are read in the chat's language). A table of its own, so `messages` keeps its row type for the earlier version still running during the update; deleting a conversation deletes its rows. Nothing existing is rewritten; the lock on `conversations` is waited for at most 5 s. Going back to an earlier version leaves the table unused: the earlier version neither returns nor fills it, so after going back every answer is read in the chat's language.

### New

- **Larger text chosen by the visitor (A+).** The chat's menu (⋯) has **Text size** with **Normal**, **Large** and **Extra large**: every view of the chat (messages, forms, Home and Help, the composer) grows by 15% or 30% on top of the widget's own **Text size** and the visitor's browser setting, while the header's title and the launcher keep their size. The choice is kept for the visitor on that site, as the language is (on that page only, where the browser lets the site store nothing). The sizes come before the languages in the menu, and a menu taller than the room under the header now scrolls inside the chat instead of being cut off (long language lists too; measured again when the window is resized, rotated or zoomed). The options are radio items of the menu, reached and chosen by keyboard and named for screen readers. [Theming](docs/theming.md#larger-text-chosen-by-the-visitor).
- **Answers read aloud.** Each answer gets a speaker button beside **Copy**: it reads the answer with a voice of the visitor's own device (the browser's speech synthesis, only voices that run on the device, so the text goes to no service), in the language the answer is written in (the new `Message.lang`, stored with the answer and returned with the conversation's messages, so an answer from an earlier visit keeps it too; absent on an answer of quotes from the sources, which is read in the chat's language; also set on the answer for screen readers), and becomes **Stop reading** while it reads. Sources, buttons, icons and screen-reader-only texts are not read; closing the chat, reading another answer, sending a question, starting dictation or leaving the page stops it. A browser without such a voice shows no button.
- **Both are settings of the widget, on to begin with for the Institutional style.** **Widgets → Messages → Reading aids**: **Larger text (A+)** and **Read answers aloud**; the API's `features.largerText` and `features.readAloud` are absent until saved, and the public configuration carries them as saved (absent until then). The console saves each only once it was saved before or ticked differently there, so saving other settings leaves an unsaved one following the style. Not saved, the widget offers both with the Institutional style it shows (the embed's `data-preset`, else the saved style) and neither with the others. Their code is a file of its own, `access.<hash>.js` (about 8 KB, 3.5 KB compressed), loaded from the widget's address only by a widget that offers one of them; the chat's file grows by about 0.5 KB compressed. [Security](docs/security.md).

## Per i clienti

### Novità

- **Testo più grande nella chat.** Dal menu della chat (⋯) il visitatore sceglie **Dimensione del testo**: **Normale**, **Grande** o **Molto grande**; la scelta resta per le visite successive sullo stesso sito.
- **Risposte lette ad alta voce.** Accanto a **Copia** ogni risposta ha un pulsante che la legge con una voce del dispositivo del visitatore, senza inviare il testo a servizi esterni; lo stesso pulsante interrompe la lettura.
- **Si attivano nelle impostazioni del widget.** **Widget → Messaggi → Aiuti alla lettura**: attivi in partenza con lo stile Istituzionale, disattivati con gli altri stili finché non si scelgono.

### Modifiche

- **Il menu della chat non viene più tagliato.** Se le voci non entrano nello spazio della chat (molte lingue o testo grande), il menu scorre al suo interno.
