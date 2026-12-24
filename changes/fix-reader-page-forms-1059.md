### Before you upgrade

- **Every page is read again once, at its source's next sync.** The page reader's version is 9 (below). The upgrade
  starts no sync by itself: each source that reads web pages reads them all in full at its own next sync, the one its
  interval sets (at most 50 sources are queued at each check, every 5 minutes) or one started by hand with **Sync**; a
  source without an interval waits for that. An API source asks for all its items again once too. Only pages whose text
  changed are cut into passages and embedded again; the others keep their passages and vectors. Uploaded HTML files keep
  the text they were read with until they are uploaded again.

### Fixes

- **A page wrapped in one form is read.** Some systems put the whole page, or its whole main area, inside one `<form>`.
  Forms were left out as controls, so such a page gave no text, or only a line. A form that holds the page's content is
  now read without its fields: what people type or pick, lists, buttons, their labels and rating blocks. The titles of
  an accordion or of tabs stay. A short page, such as a notice, is read too when the form is the whole page's, with its
  menu, or has nothing to fill in or send. A search box, a sign-in, a contact or a feedback form is left out whole as
  before, also inside such a page, or when it is all the page holds and has little text.
- **A list item whose text is written as a paragraph keeps its dash.** It was read as a dash alone on a line, with the
  text below it. It is now read on the item's line, as any other item.
- **A list on an official website keeps its last item and its lead-in.** The line that introduces a list («For those
  working abroad, the application must be:») goes at the top of the list's passage when a cut falls between them; it no
  longer pushes the list's last item out. When a list is longer than a passage, the line now also goes with each later
  passage that starts with one of the list's items; not when it starts inside an item, nor when its section has another
  list before it or a list inside it, as nobody can then tell whose items follow. A sentence written over several lines
  goes with all of them, and items may also start with «–» or «a)». The line is never carried from one section to
  another. Two passages of a page that start with the same line are both given.

## Per i clienti

### Prima di aggiornare

- **Ogni pagina viene riletta una volta, alla prossima sincronizzazione della sua fonte.** L'aggiornamento non avvia
  sincronizzazioni: ogni fonte rilegge per intero le sue pagine alla sincronizzazione successiva, quella prevista dal
  suo intervallo o una avviata a mano con **Aggiorna ora**. Si rielaborano solo le pagine il cui testo è cambiato. I
  file HTML caricati a mano mantengono il testo di prima finché non vengono caricati di nuovo.

### Correzioni

- **Si leggono anche le pagine racchiuse in un unico modulo.** Alcuni siti mettono l'intera pagina dentro un modulo, e
  l'assistente non ne ricavava alcun testo. Ora ne legge il contenuto, senza i campi e senza quello che vi è scritto. La
  ricerca, l'accesso e i moduli di contatto o di valutazione restano esclusi, come prima.
- **Le voci degli elenchi restano al loro posto.** Una voce scritta come paragrafo non viene più separata dal suo
  trattino.
- **Gli elenchi dei siti ufficiali non perdono più l'ultima voce.** La faceva perdere la frase che introduce l'elenco.
  Se l'elenco è lungo, ora la frase accompagna anche le parti successive che iniziano con una sua voce, quando è certo
  che la voce è di quell'elenco.
