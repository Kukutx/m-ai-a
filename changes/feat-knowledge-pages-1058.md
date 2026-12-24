### Before you upgrade

- **Migrations 111 and 113** add one column on `documents`, two on `knowledge_sources` and two tables (`left_out_pages`,
  `used_again_pages`); passages are not rewritten. Going back to an earlier version keeps them, but that version does not know them: a page left
  out is answered from again once its text changes or its source is saved there, and folders left out are read again. The
  first start of this version takes them out again.

### New

- **Knowledge: read what the assistant has read of a page.** *Knowledge → Documents → Read* shows a document's text as
  the assistant answers from it: by section, tables as tables, in plain text and never the page's HTML, with the day it
  was read and a link to the original page. Roles that do not change sources read the sources open to every visitor. API:
  `GET /v1/admin/sources/{id}/documents/{docId}`.
- **Conversations: from an answer to the text it used.** *Details* beside an answer lists the pages it cites first, under
  their numbers, and what the search only found after them. *Read the text* beside each document opens it as the assistant
  has it, and says when it has changed since. It is there for who may read that source. API: `sourceId` and `cited` in the
  `sources` of `GET /v1/admin/conversations/{id}/runs`.
- **Knowledge: a page can be left out of the answers, for good.** *Do not use* beside a document takes it out of every
  answer, search, list, help page and MCP call at once, also in conversations already open, whose earlier answers citing
  it are no longer given back to the model. It holds through every sync, when the page's text changes, when its address is
  written in another way (a last slash, `index.html`) under the same title, and when it moves to another address of its
  source with the same title and text. *Use again* puts it back with its current text. The same page in its own source and in others follows, where the
  person may change them, and a source that reads the page for the first time later leaves it out too and says so, when
  whoever left it out works on every site. *Use again* holds for good as well: no later sync takes the page out again. An
  address with another query (`?lang=en`) is another page. The audit log says who and which.
- **Knowledge: a file uploaded again after it was left out stays out, and the upload says so**: *saved, not used*, with
  *Use again* beside it. API: `leftOut` in the answers of an upload and of `PUT /v1/admin/sources/{id}/documents`.
- **Knowledge: folders of a website or sitemap source can be left out** (*Do not use a folder*). Their pages leave the
  answers at once, are not read any more, do not count against *Max pages* and are never taken for a list that shrank. A
  folder typed that holds no document is taken, and said to hold none.
- **Knowledge: which documents the answers cite.** *Documents* says in how many answers each one was cited and when it
  last was, over the last 30 days, 90 days or 12 months, with the dates really counted. *Show* lists the most cited first,
  or those never cited: what to keep right, and what to correct or leave out. API: `days`, `tz` and the new values of
  `show` on `GET /v1/admin/sources/{id}/pages`.
- **Knowledge: a site is checked before it is added.** *Check the site*, under the address in *Add knowledge*, says within
  a minute how many pages can be read, how many stay out (closed by the site's `robots.txt`, shown only with JavaScript,
  marked `noindex`), whether they are more than *Max pages*, and lists the site's folders ready to be left out, with how
  many pages are then read. API:
  `POST /v1/admin/sources/check-address`. See [Knowledge sources](docs/knowledge.md#before-adding-a-site).
- **Knowledge: a source no assistant uses says so.** Such a source is up to date and changes no answer: its row now reads
  *No assistant uses it*, with *Choose the assistant* beside it (or, for an editor, whom to ask), and *Add knowledge* asks
  which assistant should use it, chosen already when there is one only. API: `inUse` on a source.
- API: `GET /v1/admin/sources/{id}/pages` and `/folders`, `POST` and `DELETE /v1/admin/sources/{id}/left-out`;
  `leftOutFolders` when a source is created; `leftOutFolders` and `leftOutPages` on a source, `leftOut` on a document.
  See [Knowledge sources](docs/knowledge.md#what-was-read-and-what-is-left-out).

### Changed

- **Knowledge: the list of a source's documents** is searched by the words of title and address, in any order, over all of
  them (before, only over the ones shown), and filtered by what the answers use. Delete is behind «⋯» and says that a page still on its site comes
  back.
- **Knowledge: a source that could not be read says why in words**, and what to do: the console showed only the server's
  own message. New reasons where a sync only said that no page could be read: the site's `robots.txt` closes its pages
  (`robots_closed`, with the name to allow there in `reader`), they show their content only with JavaScript (`needs_javascript`), they ask not to be indexed
  (`noindex`).
- **Knowledge: a website whose list suddenly shrinks keeps its pages until someone confirms**, as for the other sources:
  when a sync finds less than half of them, or a start page that leads to no other, the source reads *list to accept*.
  `shorterList.listedBy` can be `website`, and `acceptShorterList` works for these sources.
- **Knowledge: a website whose address is corrected asks before the documents outside the new one are removed.** The save
  says how many they are, they stay, and the source reads *to confirm* until someone confirms or corrects the address
  again. The question says how many documents are deleted and shows both addresses, and a message says how many went. API:
  `outside` in the answer of `PATCH /v1/admin/sources/{id}`; `outside` and `oldUrl` in `shorterList`; `acceptedRemoved`
  on a source.
- **Knowledge: the list of sources stays still when a read ends**: its columns keep their width, the row under the
  pointer its place, and the message that the source is being read goes. On a phone, a source says its last update once.
- **Conversations: *Answer details* starts with the sources**, then the tools; times, tokens and model come after. It takes
  the place of the window it is opened from, as the documents do, and gives it back when it closes.
- **Knowledge: after adding a source for uploaded documents, the upload opens by itself.** The list calls that type
  *Uploaded documents*, as the form does, and the page without sources names files too.

### Fixes

- **Knowledge: `robots.txt` is read as the standard says** (RFC 9309): a group counts only when it names this crawler
  whole, not the start of its name, and a file over 512 KiB is followed up to there instead of being taken as missing.
- **Knowledge: a source whose address or reading settings are changed is read again by itself**, once, also when it is
  changed while a read is running (then right after it). Before, the answers stayed on the old pages until the next
  scheduled sync, or for good without a schedule. The old documents answer until the new read ends well. API: `reread` in
  the answer of `PATCH /v1/admin/sources/{id}`.
- **Knowledge: a sync asked for just as another one of the same source ends** runs a few seconds later. Before, with more
  than one server, it could end without reading anything and leave the source *queued*.
- **Knowledge: a source is deleted at the first try also while it is being read.** The delete waits for the page being
  written, then takes the whole source. Before, now and then it answered that the server was busy (`503`), and a second
  try was needed.

## Per i clienti

### Novità

- **Base di conoscenza: si legge che cosa l'assistente ha letto di una pagina.** In **Documenti**, **Leggi** mostra il
  testo da cui risponde, con le tabelle, il giorno in cui è stato letto e il collegamento alla pagina originale.
- **Conversazioni: da una risposta al testo che ha usato.** **Dettagli** elenca prima i documenti che la risposta cita,
  con il loro numero, poi quelli che la ricerca ha solo trovato. **Leggi il testo** li apre come li ha l'assistente: se
  uno è superato, da lì si sceglie **Non usare questo documento**.
- **Base di conoscenza: si può scegliere che le risposte non usino una pagina, per sempre.** Con **Non usare** le risposte
  smettono subito di usarla, anche nelle conversazioni già aperte, e continuano a non usarla dopo ogni aggiornamento,
  anche se la pagina cambia testo o indirizzo. Se lo sceglie chi lavora su tutti i siti, vale anche per le fonti aggiunte
  in seguito. Con **Usa di nuovo** torna nelle risposte, con il testo più recente. Vale anche per un'intera cartella del
  sito, ad esempio le notizie di un anno passato.
- **Base di conoscenza: un file caricato di nuovo dopo aver scelto «Non usare» resta non usato**, e il caricamento lo
  dice: **salvato, non usato**, con **Usa di nuovo** lì accanto.
- **Base di conoscenza: si vede quali documenti sono citati.** In **Documenti**, la colonna **Citato** dice in quante
  risposte compare ogni documento e quando l'ultima volta, negli ultimi 30 giorni, 90 giorni o 12 mesi. **Mostra** elenca
  i più citati, oppure quelli mai citati: così si capisce che cosa tenere aggiornato e che cosa non usare più.
- **Base di conoscenza: un sito si controlla prima di aggiungerlo.** In **Aggiungi una fonte**, **Controlla il sito**
  dice entro un minuto quante pagine si possono leggere, quali no e perché, e mostra le cartelle del sito: basta spuntare
  quelle che non servono alle risposte.
- **Base di conoscenza: una fonte che nessun assistente usa lo dice.** La sua riga mostra **Nessun assistente la usa** e il
  modo di rimediare; **Aggiungi una fonte** chiede subito quale assistente deve usarla.

### Modifiche

- **Base di conoscenza:** quando una fonte non si riesce a leggere, la sua riga dice perché e che cosa fare, ad esempio
  che il sito chiude le pagine ai programmi automatici o le mostra solo con JavaScript.
- **Base di conoscenza:** nell'elenco **Documenti** si cerca tra tutti i documenti della fonte, con le parole del titolo o
  dell'indirizzo in qualsiasi ordine.
  **Elimina** è nel menu **⋯**.
- **Base di conoscenza:** un sito web che all'improvviso mostra molte meno pagine, ad esempio perché è in manutenzione,
  le conserva finché qualcuno conferma, come già le altre fonti.
- **Base di conoscenza:** quando si cambia l'indirizzo di un sito e alcuni documenti ne sono fuori, il messaggio dice
  quanti: restano finché qualcuno li elimina o corregge l'indirizzo. La domanda mostra quanti documenti si
  eliminano, il vecchio e il nuovo indirizzo e i primi titoli.
- **Base di conoscenza:** l'elenco delle fonti resta fermo quando una lettura finisce, e il messaggio che la annunciava si
  chiude.
- **Conversazioni:** **Dettagli della risposta** comincia dalle fonti; tempi, token e modello vengono dopo.
- **Base di conoscenza:** dopo aver aggiunto una fonte **Documenti caricati** si apre subito il caricamento dei file.

### Correzioni

- **Base di conoscenza:** quando si corregge l'indirizzo di una fonte, o quante pagine leggere, la rilettura parte da
  sola, anche se in quel momento ne è in corso un'altra (parte appena quella finisce). Fino ad allora le risposte
  continuano a usare le pagine lette prima.
- **Base di conoscenza:** una fonte si elimina al primo tentativo anche mentre si sta aggiornando.
