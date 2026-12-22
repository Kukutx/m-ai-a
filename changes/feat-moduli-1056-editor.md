### New

- **An assistant offers only the groups chosen for it.** In the assistant's «Human handoff», under the confirmation
  tick, «Offices to choose from» (or «Groups to choose from», as the organization names them): all of them, those
  added later too, or only those ticked; none ticked sends requests to the general queue. It shows when the
  organization has groups and the confirmation is on; the version comparison names the groups, and a version saved
  when a chosen group was deleted says so. Needs a server with `handoff.teamIds`; an older one shows nothing new.
- **The server's settings name the floor of answers that only quote passages.** `GET /v1/admin/settings` returns
  `serverDefaults.quotesMinRelevance`; an assistant that leaves the floor to the server shows what that is, such as
  «Server setting (Lenient)», to roles that may read the settings.

### Changed

- **Widgets and Assistants: one set of row actions at every width.** Both lists begin with Edit (or View); then Embed
  and Pause or Resume (Widgets) or History (Assistants), each its word on a large screen and its icon on a smaller one,
  named on hover and on focus, as in the console's other lists. What deletes keeps its word: Delete in the assistant's
  row; in the widget's «⋯», after the test page and a line, Rotate secret and Delete. Pause and Resume still ask first; a
  paused widget says so under its name, and the focus stays on the toggle.
- **«Privacy and features» says what each choice does.** The section opens with what it holds and one reminder to
  write what is turned on in the privacy notice; «Files to the team», the leave-a-contact form and the
  acknowledgement's «Also ask before» say what the visitor can do or what waits, instead of sending the administrator
  to the data protection officer. No default changes.
- **Widget and assistant editors: clearer words.** The hints of «Who can use the assistant» and «Font» describe the
  option chosen; «When the chat is opened again» says under it whether the choice follows the default if that changes
  («New conversation») or stays («New conversation, always»); the assistant's time zone is picked from a list; a
  knowledge source's access reads «Everyone» or «Anyone signed in», not «public»; the change note («Note (optional)»)
  says in its hint what to write and is not offered on a new assistant. Italian: the icon's default «Predefinita», the
  masking tick «Oscura i dati personali», examples starting «es.».

### Fixes

- **The start-screen links and the privacy acknowledgement on tablets and phones.** Each field has its own label where
  the editor is narrow, instead of column headings that ran into each other on an upright iPad and were hidden on a
  phone; Label and Address get more room on a laptop.
- **Nothing past a phone's width in «What visitors see now»**, and «(z-index)» no longer breaks at its hyphen.
- **The categories of the widget and assistant editors on a phone** fade where the row goes on, on both sides, with
  the console's one rule for such rows (as the Inbox's views), and the chosen category stays in sight (RF-18).
- **The «… saved at …» notice stays above the readiness check** that opens after saving a widget or an assistant,
  instead of half hidden under it.

## Per i clienti

### Novità

- **Un assistente può proporre solo alcuni uffici.** Nell'inoltro a un operatore si sceglie tra quali uffici (o
  gruppi) il visitatore può scegliere: tutti, anche quelli aggiunti in seguito, oppure solo alcuni; senza nessuno
  scelto le richieste vanno alla coda generale.

### Modifiche

- **Widget e assistenti: le azioni di ogni riga sono le stesse a ogni larghezza.** Entrambi gli elenchi iniziano con
  «Modifica»; sullo schermo grande ogni azione ha il suo nome, su quello piccolo un'icona che mostra il nome. «Elimina»
  resta sempre una parola: nella riga dell'assistente, nel menu «⋯» del widget. Sospendere e riprendere un widget
  chiedono sempre conferma, e il widget sospeso lo dice nella sua riga.
- **«Privacy e funzioni» dice cosa fa ogni scelta**, con un solo promemoria: quello che si attiva va scritto
  nell'informativa privacy. Nessuna impostazione predefinita cambia.
- **Moduli di widget e assistenti più chiari.** Le spiegazioni seguono l'opzione scelta, il fuso orario si sceglie da
  un elenco, l'accesso di una fonte si legge in parole («Tutti», «Chi ha effettuato l'accesso») e la nota della modifica
  dice cosa scrivere.

### Correzioni

- **Collegamenti della schermata iniziale leggibili su tablet e telefono**, ogni campo con la sua etichetta.
- **Sul telefono le sezioni del widget e dell'assistente** sfumano dove la riga continua e la sezione scelta resta in
  vista.
- **L'avviso «… salvato alle …» resta sopra la verifica prima della pubblicazione**, invece di finire coperto.
