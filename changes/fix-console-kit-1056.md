### Changed

- **The new console (preview): a row's actions are icons, at every size of screen.** In Conversations, Insights,
  Knowledge, a conversation's messages, the verified answers and the documents each row had one or two outlined buttons
  with their words, which filled the row on a computer and wrapped on a phone. What people do most is now an icon at the
  end of the row, with its name under the pointer, on the keyboard's focus and for a screen reader; the rest is behind
  «⋯», each with its icon and its word, a delete last and apart. On a phone or a tablet, where nothing says an icon's
  name, only an icon that is clear alone (edit, sync, upload, delete, the eye of «Vedi la risposta») stays outside, one
  a row, and «⋯» has every action in words. «Aggiorna ora» cannot be pressed while an update runs, and says so under the
  pointer, in the menu and to a screen reader. What was just done is said in the row and is no longer in its menu. One
  action has one icon everywhere: adding to a test set is a list with a plus, no longer a flask, and reactivating a
  customer the power sign, no longer the triangle of «Test». The room this leaves stays empty. «Domande più frequenti»
  says in one line what its button does, a question already answered says so in words with a tick, and a page's main
  button, a window's buttons and «Approva» keep their words.
- **The new console (preview): a row's second line stands close under its name,** however tall the actions beside them, and
  has the row's whole width where it would wrap more for them; a date and its time part only where the line is narrower
  than the two together, and then before the time. In a conversation a message's actions stand at the end of its first
  line, the eye beside «Corretta il…». Insights' three lists of questions read alike: the question across the row, under
  it its date and how often it was asked; in a wide list the actions take half of the row at most.
- **The widget's test page opens from «Apri la prova»** in the classic console's Italian menu: it was «Prova», the word of
  what runs a test in the page. The texts and the guide that send there say the same.
- **The new console (preview): what floats over the page is lighter.** A tooltip was a dark chip and a menu a flat card.
  Both are now on the panel's colour with the page showing through a little, blurred, with a thin edge and a soft shadow, in
  light and dark and in every theme. Their text keeps 4.5:1 over anything behind them, and they are solid for a person
  who asks for less transparency, more contrast or a contrast theme, and where the browser cannot blur. «Aiuto» in the bar
  at the top and its panel's «Chiudi» say their names in the same tooltip. A menu cut by
  the screen shows a shade where more of it is hidden.
- **The new console (preview): 44 px for a finger.** On a touch screen buttons with words, fields, lists to choose from and
  toggles are 44 px tall, at every text size (no taller with larger text, never lower than the control itself); a button
  without words keeps its look and answers over 44 × 44 px; a tick box, a radio or a switch answers over its whole row.
  With a mouse nothing changes.
- **The new console (preview), Conversations on a phone: «Esporta» and an answer's details take the whole screen,** as
  every other window with a form or a list.

### Fixes

- **The new console (preview): Insights fits a small phone with large text.** At 320 px with the text at 200 % the page
  scrolled sideways: the figures stand one to a row where a long name would not fit two, and «Analizza gli ultimi 30
  giorni» wraps.
- **The new console (preview): a window opened from a menu shows no ring round its title.** The title takes the focus so
  that a screen reader starts there; it is no control.
- **The new console (preview): a tooltip never names another button.** When the pointer went quickly from a row's button to
  the next, the first one's name stayed: over the bin it could say «Documenti». It now goes as soon as the pointer is
  neither on its button nor on it; Escape or a press takes it away, and a pressed button's stays away until the pointer
  has left it. The name of a button reached with the keyboard stays while the page scrolls to it. Where a tooltip covered a button of the row above
  that button could not be pressed; now the tooltip gives way to it. After a menu, a window or the help panel closes, its button's
  name no longer comes up over the page.

## Per i clienti

### Modifiche

- **Nuova console (anteprima): le azioni di una riga sono icone.** In Conversazioni, Analisi, Base di
  conoscenza, risposte verificate e documenti le righe hanno meno testo e più spazio: le azioni più usate sono icone, con il nome che compare passando con
  il mouse o arrivando con la tastiera; le altre sono nel menu «⋯», ognuna con la sua icona e il suo nome. Su telefono e
  tablet resta fuori al massimo un'icona, di quelle che si capiscono da sole, e il menu elenca tutte le azioni per nome.
- **Nuova console (anteprima): righe più ordinate.** La seconda riga sta subito sotto il nome e data e ora
  restano insieme. In Analisi i tre elenchi di domande si leggono allo stesso modo: la domanda, poi la data e
  quante volte è stata fatta.
- **Widget: «Prova» ora si chiama «Apri la prova»,** perché apre la pagina di esempio in una nuova scheda.
- **Nuova console (anteprima): suggerimenti e menu più leggeri.** Lo sfondo lascia intravedere la pagina,
  leggermente sfocata, e segue il tema scelto. Chi nel proprio dispositivo ha chiesto meno trasparenza o più contrasto li vede con
  lo sfondo pieno.
- **Nuova console (anteprima): più comoda da usare con le dita.** Su telefono e tablet pulsanti, campi, caselle e
  interruttori si toccano più facilmente. Con il mouse non cambia nulla.

### Correzioni

- **Nuova console (anteprima): il nome che compare su un pulsante è sempre il suo.** Passando in fretta da un pulsante a
  quello accanto poteva restare il nome del primo, e il nome di un pulsante poteva coprire quello della riga sopra.
