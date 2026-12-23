### Changed

- **Channel adapters: a field required only with some settings says so as data**, `neededWith: { field, value }` (any
  value when `value` is absent) beside `onlyWith`, in the fields the API lists for each provider: the server counts it
  as missing, and the console as the form is typed. It replaces an adapter's `requiredFor` (WhatsApp's app secret,
  header name and template language).

### Fixes

- **Actions: «Ask the visitor before each call» stands right under Method and URL.** It follows the method until it is
  touched; under the headers it changed out of sight, so a new action seen ticked could be saved without asking once GET
  was chosen.
- **Channels: a row's «Switch on» with fields still to fill in opens the channel's window at the first of them**, marked
  with «Required to switch the channel on.», as the window's own button does. Before, WhatsApp answered «not possible»
  without naming a field and Telegram showed a code name under an error's title. Nothing is saved or switched on.
- **Channels: «Switch on» in the window is the main action only when it can work.** It counts every field the provider
  always needs, also one emptied after saving (a saved secret's empty box keeps it), and follows the settings: with the
  header check the app secret is not needed, with a template that reopens the chat its language is. Secrets the server
  cannot read count as missing until entered again; a saved secret that a new provider address would clear counts as
  missing too, judged against the address last saved (also after «Switch on» saved a new one); a provider address
  saved empty is asked for, and its default typed in is not a move. What the server makes itself (a simulator's signing
  secret) is never asked for. Pressed, it still checks by itself. The line «To fill in before switching on» above it
  names only what is missing now, and goes when nothing is; a field needed only with some settings is named optional
  or not as they stand.
- **Dialogs: a field focused after a refused save stops with its name above it**, not right under the dialog's head with
  its name hidden, when the name, the field and its message fit together; otherwise the field and its message win. A
  long group's name is never what is shown: in Operator hours on a phone, a special day saved without its date no
  longer sends the page up to «Special days» with the date out of sight.
- **Channels on a 360 px phone with larger text: the fields of a channel's window stay inside their box.** 1.0.56 left
  some of them a few pixels past it at 125 %.
- **Playbooks: who may only read cannot type in a playbook** and is not asked about leaving without saving, as in
  Actions, MCP servers and Channels.
- **Small looks:** an MCP server's protocol version is never broken inside its date on a tablet; «disabled» on its own
  line in Playbooks starts where the title does; on a phone a disabled action or MCP server with a second chip says
  «disabled» once, in its row's head; a channel's name in the questions about switching it off or deleting it, and a
  model's name in the readiness check's lines about searching official websites, stand between «» in Italian and “” in
  Chinese; in Quick setup, «Create» with no choice says so on a line above the cards instead of moving every card one
  place (the same in every list of choices).

## Per i clienti

### Correzioni

- **Azioni:** «Chiedi conferma al visitatore prima di ogni chiamata» è subito sotto Metodo e URL, dove si vede quando
  cambia.
- **Canali:** «Accendi» nella riga di un canale a cui mancano dati apre la finestra del canale sul primo campo da
  compilare, già segnalato; nulla viene salvato né acceso. Nella finestra, «Accendi» diventa il pulsante principale solo
  quando il canale può funzionare, anche secondo il modo scelto per verificare le chiamate e il modello che riapre la
  conversazione; la riga «Da compilare prima di accendere» indica solo ciò che manca in quel momento, e un indirizzo
  del fornitore cambiato e salvato non chiede più di nuovo il token.
- **Finestre:** dopo un salvataggio rifiutato il campo da correggere compare con il suo nome sopra, non nascosto sotto
  il titolo della finestra. In Orari degli operatori sul telefono, un giorno particolare senza data resta in vista
  con il suo messaggio, invece di far salire la pagina fino a «Giorni particolari».
- **Canali su un telefono da 360 px con il testo più grande:** i campi della finestra di un canale restano dentro il
  loro riquadro.
- **Procedure:** chi ha solo accesso in lettura non può scrivere nei campi e non riceve la domanda sull'uscita senza
  salvare.
- **Piccoli ritocchi:** la versione del protocollo di un server MCP resta intera; «disattivato» su una riga propria è
  allineato al titolo; sul telefono un'azione o un server MCP disattivato con un secondo contrassegno dice «disattivato»
  una volta sola; nella configurazione rapida il messaggio «Scegli una delle opzioni.» compare sopra le schede senza
  spostarle.