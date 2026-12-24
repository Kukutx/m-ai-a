### Changed

- **A newer version of the console is offered in the console's frame.** On a computer a row over **Help** in the side menu:
  a press reloads the page, asking first about unsaved changes, and its × puts it off for that version. In a menu without
  room for one more row, and on a phone (in the bar at the top), it is an icon with a dot, which opens a small panel with
  **Reload** and **Later**. In the menu folded to its icons it is a badge on your account's picture, and the first entry of
  the account's menu. It was a line at the top of the page, and pushed down what one was reading or about to press. In the
  menu it comes and goes without moving anything under the pointer: where it would, it waits until the pointer has left.
- **Conversations has one Export on a computer too**, as Overview and the phone have: a button whose menu names the two
  formats, CSV and NDJSON, for the last 30 days.
- **After a save, widgets and assistants say «Saved at 21:45»**, an assistant with its version, without repeating the name.

### Fixes

- **Whoever signs in at the provider's console by mistake is told where they are.** With `CONSOLE_PREVIEW=platform` a
  customer's person was sent to the classic sign-in page, empty and without a word. It now says «Sign in here: this is your
  organization's console.», the same for a key, a password and a code. Who may enter where does not change.
- **A save is said once.** The message at the bottom covered the readiness check that opens after a widget or an assistant is
  saved. That window's first line now says what was saved and when, and the message shows only where no such window opens.
- **A long name shows from its start** when a widget, an assistant or any other window opens on its name. What one types still
  goes on at its end.
- **In a conversation's window the visitor's code stays whole on a phone**, on as many lines as it needs, and **Details** and
  **Correct this answer** beside an answer are underlined words, side by side under a finger too, as in the Inbox.
  **Answer details** no longer slides sideways for a long code or address.
- **The buttons of the bar at the top of a phone are as wide as a finger needs**, 44 px instead of 32, their icons where they
  were; and a menu's entry no longer leaves one word alone on its last line.
- **A menu closed by a press on the page's text gives the focus back to its button**, for whoever goes on with the keyboard or
  a screen reader: a row's «⋯», **Export**, the account's menu, an editor's categories on a phone.

## Per i clienti

### Modifiche

- **La nuova versione della console si annuncia nel menu, senza spostare la pagina.** Sul computer è una riga sopra **Aiuto**:
  un clic ricarica la pagina, la × rimanda. Nel menu ridotto alle icone è un segno sulla tua immagine: la voce per
  ricaricare è la prima del menu dell'account. Sul telefono è un'icona nella barra in alto, che apre **Ricarica** e
  **Più tardi**.
- **In Conversazioni c'è un solo pulsante Esporta**, come in Panoramica: i formati CSV e NDJSON sono nel suo menu.

### Correzioni

- **Dopo un salvataggio il messaggio in basso non copre più l'elenco di ciò che manca** per pubblicare un widget o un assistente:
  la prima riga dell'elenco dice che cosa è stato salvato e a che ora.
- **I nomi lunghi si leggono dall'inizio** quando apri un widget o un assistente.
- **Sul telefono il codice del visitatore si legge per intero** nella finestra di una conversazione; **Dettagli** e **Correggi
  questa risposta** stanno su una riga sotto il nome, sottolineati e facili da toccare.
- **I pulsanti della barra in alto sul telefono si toccano meglio**: sono larghi 44 px invece di 32.
- **Se chiudi un menu con un clic sul testo della pagina, la tastiera riparte dal pulsante che lo aveva aperto.**
- **Se accedi alla console sbagliata, la pagina di accesso ti dice dove sei** e che puoi accedere lì.
