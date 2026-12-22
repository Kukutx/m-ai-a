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

- **Widgets and Assistants: one set of row actions at every width.** The main action in its word, then Embed, Pause or
  Resume (Widgets) and History (Assistants), each its word on a large screen and its icon on a smaller one, named on
  hover and on focus; «⋯» holds the test page and, after a line, Rotate secret and Delete, also in Assistants. Pause
  and Resume still ask first; a paused widget says so under its name, and the focus stays on the toggle.
- **Widget and assistant editors: clearer words.** The hints of «Who can use the assistant» and «Font» describe the
  option chosen; the default of «When a visitor comes back» reads «Default (New conversation)»; the assistant's time
  zone is picked from a list; a knowledge source's access reads «Everyone» or «Anyone signed in», not «public»;
  «Change note (optional)» says in its hint what to write and is not offered on a new assistant. Italian: the icon's
  default «Predefinita», the masking tick «Oscura i dati personali», examples starting «es.».

### Fixes

- **The start-screen links and the privacy acknowledgement on tablets and phones.** Each field has its own label where
  the editor is narrow, instead of column headings that ran into each other on an upright iPad and were hidden on a
  phone; Label and Address get more room on a laptop.
- **Nothing past a phone's width in «What visitors see now»**, and «(z-index)» no longer breaks at its hyphen.
- **The «… saved at …» notice stays above the readiness check** that opens after saving a widget or an assistant,
  instead of half hidden under it.

## Per i clienti

### Novità

- **Un assistente può proporre solo alcuni uffici.** Nell'inoltro a un operatore si sceglie tra quali uffici (o
  gruppi) il visitatore può scegliere: tutti, anche quelli aggiunti in seguito, oppure solo alcuni; senza nessuno
  scelto le richieste vanno alla coda generale.

### Modifiche

- **Widget e assistenti: le azioni di ogni riga sono le stesse a ogni larghezza.** Sullo schermo grande con il loro
  nome, su quello piccolo con un'icona che mostra il nome; «Elimina» è sempre nel menu «⋯». Sospendere e riprendere
  un widget chiedono sempre conferma, e il widget sospeso lo dice nella sua riga.
- **Moduli di widget e assistenti più chiari.** Le spiegazioni seguono l'opzione scelta, il fuso orario si sceglie da
  un elenco, l'accesso di una fonte si legge in parole («Tutti», «Chi ha effettuato l'accesso») e la nota della modifica
  dice cosa scrivere.

### Correzioni

- **Collegamenti della schermata iniziale leggibili su tablet e telefono**, ogni campo con la sua etichetta.
- **L'avviso «… salvato alle …» resta sopra la verifica prima della pubblicazione**, invece di finire coperto.
