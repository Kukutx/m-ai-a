### New

- **An assistant offers only the groups chosen for it.** In the assistant's «Human handoff», under the confirmation
  tick, «Offices to choose from» (or «Groups to choose from», as the organization names them): all of them, those
  added later too, or only those ticked; none ticked sends requests to the general queue. It shows when the
  organization has groups and the confirmation is on or the group is chosen automatically; the version comparison names the groups. A group ticked and
  deleted meanwhile is named in the answer to Save and in «Try it», to untick it there and save again. Needs a server
  with `handoff.teamIds`; an older one shows nothing new.
- **The server's settings name the floor of answers that only quote passages.** `GET /v1/admin/settings` returns
  `serverDefaults.quotesMinRelevance`; an assistant that leaves the floor to the server («Server setting») says under
  it what that is now, such as «Lenient», and that the assistant follows it if it changes, to roles that may read the
  settings.

### Changed

- **Widgets and Assistants: one set of row actions at every width.** Both lists begin with Edit (or View); then Embed
  and Pause or Resume (Widgets) or History (Assistants), each its word on a large screen and its icon on a smaller one,
  named on hover and on focus, as in the console's other lists. What deletes keeps its word: Delete in the assistant's
  row; in the widget's «⋯», after the test page and a line, Rotate secret and Delete. Pause and Resume still ask first; a
  paused widget says so under its name, and the focus stays on the toggle. Where the actions are words, Pause and
  Resume are as wide as each other, so the actions of every row stand in line; each allowed website keeps together,
  the line breaking between them. Pause reads the widget again first: paused meanwhile with a notice, the question
  says so and keeps the notice, where it used to turn it into hiding the chat.
- **«Privacy and features» says what each choice does.** The section opens with what it holds and one reminder to
  state in the privacy notice what is turned on; «Voice input» says in sight that Chrome and Edge send the audio to
  their maker; «Files to the team», the leave-a-contact form and the acknowledgement's «Also ask before» say what the
  visitor can do or what waits, instead of sending the administrator to the data protection officer. Keeping a
  conversation on the device advises, for shared computers, the question at the close (each person decides) instead
  of leaving keeping off, and on a kiosk to leave it off; the question's details say what No does there, that it is
  asked with a request left for the team, when No deletes nothing, and that History shows the tab's last 6
  conversations and the one kept (with the keeping change of 1.0.56). No default changes.
- **Widget and assistant editors: clearer words.** The hints of «Who can use the assistant» and «Font» describe the
  option chosen; «When the chat is opened again» says under it whether the choice follows the default if that changes
  («New conversation») or stays («New conversation, always»); the assistant's time zone is picked from a list; a
  knowledge source's access reads «Everyone» or «Anyone signed in», not «public»; the change note is «Note for the
  history (optional)», on one line beside Save from a tablet up, and is not offered on a new assistant. Italian: the icon's default «Predefinita», the
  masking tick «Oscura i dati personali», examples starting «ad es.», as everywhere in the console.

- **The readiness check opened from a widget's «Embed code» fixes in place.** An item of that widget («Allowed
  websites», «Privacy notice») opens its category and field in the same editor: the check closes and nothing typed is
  lost.
- **The version comparison names the national laws and the official websites**, part by part, so two versions that
  differ only there are told apart; a value taller than its cell is reached with Tab and named.

### Fixes

- **The start-screen links and the privacy acknowledgement on laptops, tablets and phones.** Four fields of a link
  stand in a line only where each text field gets 200 px; narrower, two a line, each with its own label and «×»
  level with the boxes, while each field keeps about 195 px; one a line on an upright iPad and a phone. Before, column
  headings ran into each other on an upright iPad and were hidden on a phone.
- **A long knowledge source name stays beside its tick box on a phone**, and an assistant's lists of tick boxes
  (sources, actions, playbooks, MCP servers) have their boxes on the same edge as the editor's other ticks.
- **What a tick opens under it** (the privacy acknowledgement's languages and options) starts where the tick's text does,
  a little apart from its hint; on a phone it takes the whole width.
- **The answer to Save in the widget and assistant editors** takes at most about a third of the window and scrolls,
  with the keyboard too, as in the console's other dialogs.
- **Nothing past a phone's width in «What visitors see now»**, and «(z-index)» no longer breaks at its hyphen.
- **The categories of the widget and assistant editors on a phone** fade where the row goes on, on both sides, with
  the console's one rule for such rows (as the Inbox's views), and the chosen category stays in sight (RF-18).
- **The «… saved at …» notice stays above the readiness check** that opens after saving a widget or an assistant,
  instead of half hidden under it.

## Per i clienti

### Novità

- **Un assistente può proporre solo alcuni uffici.** Nell'inoltro a un operatore si sceglie tra quali uffici (o
  gruppi) il visitatore può scegliere: tutti, anche quelli aggiunti in seguito, oppure solo alcuni; senza nessuno
  scelto le richieste vanno alla coda generale. Un ufficio eliminato nel frattempo viene indicato per nome, da
  togliere senza ricaricare la pagina.

### Modifiche

- **Widget e assistenti: le azioni di ogni riga sono le stesse a ogni larghezza.** Entrambi gli elenchi iniziano con
  «Modifica»; sullo schermo grande ogni azione ha il suo nome, su quello piccolo un'icona che mostra il nome. «Elimina»
  resta sempre una parola: nella riga dell'assistente, nel menu «⋯» del widget. Sospendere e riprendere un widget
  chiedono sempre conferma, e il widget sospeso lo dice nella sua riga. Se un widget è stato sospeso nel frattempo
  con un avviso, «Sospendi» lo dice e conserva l'avviso.
- **«Privacy e funzioni» dice cosa fa ogni scelta**, con un solo promemoria: indicare nell'informativa privacy quello
  che si attiva. La dettatura vocale dice che Chrome ed Edge inviano l'audio al loro produttore; per i computer
  condivisi si consiglia la domanda alla chiusura della chat. Nessuna impostazione predefinita cambia.
- **Moduli di widget e assistenti più chiari.** Le spiegazioni seguono l'opzione scelta, il fuso orario si sceglie da
  un elenco, l'accesso di una fonte si legge in parole («Tutti», «Chi ha effettuato l'accesso») e la nota della modifica
  si chiama «Nota per la cronologia (facoltativa)».
- **La verifica prima della pubblicazione aperta dal widget** porta al campo da correggere nello stesso modulo, senza
  perdere quanto scritto; il confronto tra versioni mostra anche leggi e siti ufficiali.

### Correzioni

- **Collegamenti della schermata iniziale leggibili su portatile, tablet e telefono**, ogni campo con la sua
  etichetta; il nome lungo di una fonte resta accanto alla sua casella sul telefono.
- **Sul telefono le sezioni del widget e dell'assistente** sfumano dove la riga continua e la sezione scelta resta in
  vista.
- **L'avviso «… salvato alle …» resta sopra la verifica prima della pubblicazione**, invece di finire coperto.
