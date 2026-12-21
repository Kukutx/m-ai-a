### New

- **Law texts: a follow-up keeps the law the last answer relied on.** When the latest of the last two answers cited articles read from Normattiva, a follow-up («e se pago dopo?», «e quanto tempo ho?») gets them again among its sources, read as they are in force today, with the commi that answer named (at most three articles): the model answers from the same article instead of from memory, and its sentences pass the answer check without a new read. Texts read in the day come from the server's cache; a read that takes more than 3 seconds is left out (the model can still read the article with the tool). These reads take neither the conversation's nor the day's limit: they were counted when first read. Single answers (previews, quality tests) given a history do the same with the article links in its answers. Details: [tools](docs/tools.md#national-law-texts).

- **Console: national laws and official websites in the assistant form.** Under **Knowledge**, **National laws** and **Official websites** switch `lawSources` and `officialSources` on and off without the API: the starter list (16 articles for a Comune, 17 websites of national bodies) in one click, the articles chosen (what people ask and the article's link on Normattiva, pasted as copied: the form keeps its identifier) or the websites one per line, and how many readings or searches a conversation and a day may use, with the defaults filled in. What a part needs shows while it is on; turned off, its choices are kept. Italian, English and Chinese.

### Changed

- **Law texts: the starting list for a Comune has 16 articles.** `MUNICIPAL_LAW_ARTICLES` adds the right to environmental information (D.Lgs. 195/2005, art. 3), listed before the general right of access so that it is read first for questions on air, water, waste and pollution.
- **Law texts: requests to Normattiva wait their turn in one queue.** They stay at least 2 seconds apart; a request whose answer is stopped leaves the queue at once, so the ones after it move up, and one that would wait more than 12 seconds is not queued: the model is told the text could not be read now.
- **Law texts: an article from a local copy is said in force on the day of the copy.** The date in a collection file's name is the whole act's version, not the article's: the answer no longer gives it as the date the article is in force since.

### Fixes

- **Law texts: a right sentence on an article read is no longer taken out for how it states its numbers or names its act.**
  - The numbers an article states are its own: not its commi numbers, the references it makes («ai sensi dell'articolo 7, comma 3»), its update notes, the date of an act it cites, nor «una»; «un anno» states 1. Shapes that are always references («2016/679», «22 gennaio 2008, n. 37», «n. 12 del 2015», a regional law's number) state no number.
  - A sentence's numbers and dates are compared with the passages its own references match, and with the passages it cites only when it names no law.
  - A counting word from two to ten is a number («servono due testimoni», «in tre rate», «dei due terzi», «entro i tre giorni») except when it counts the things it names after an article, with no unit or quantity word («le due parti», «i tre moduli»).
  - An act's own date after its name («il regolamento anagrafico del 1989») is no claim.
  - A sentence that repeats what an article read says of another article («nei casi previsti dall'art. 24», after art. 25 that says so) stays; one that says what the other article provides, unread, still goes.
  - An act named only by its number and year («D.M. 37/2008», «decreto 36/2023») stays when a page or an article the sentence relies on names it the same way; «decreto 36/2023» is the act read, or named by the organisation's page («D.Lgs. 36/2023», «codice dei contratti pubblici»), with that number and year; an act the reader does not know stays when the cited article's title names it.
  - A link to an article on normattiva.it names that article: the words around it are checked against it, and its address is neither a reference nor a number.
  - The «taken from normattiva.it» line is only the server's own words or the site with its links; a sentence that points to the site is judged as law. The line whose own words name or cite an article read is law: it stays with the sentence it stands for.
  - A sentence that repeats what an article read says of another keeps a word that turns or narrows it («non», «mai», «senza», «solo», «salvo», «entro», «dopo» …) only when the article's line says it too: «non è mai ammesso» of what the article says «è ammesso» goes.
  - How many sentences with a number but no law an answer that relies on a law keeps is logged (`unchecked`, a count, no text); numbers the organisation's page they cite states (its hours, fees) are not counted.
- **Law texts: decrees of the President of the Council of Ministers are read from their page.** The open-data API refuses their addresses, as it does those of decrees of the President of the Republic; a refusal no longer pauses the API for everyone.
- **Law texts: an article page whose blocks never end is read in linear time.** Each comma without its end runs to the next comma.

## Per i clienti

### Novità

- **Testi di legge: la domanda successiva tiene la norma della risposta precedente.** Se l'ultima risposta si basava su un articolo letto da Normattiva, alla domanda che segue («e se pago dopo?», «e quanto tempo ho?») l'assistente ha di nuovo quell'articolo nel testo in vigore oggi e risponde da lì, senza rileggerlo e senza consumare le letture della conversazione.

- **Console: leggi nazionali e siti ufficiali nella scheda dell'assistente.** In **Assistenti** → **Modifica** → **Base di conoscenza** si accendono e si spengono **Leggi nazionali** (Normattiva) e **Siti ufficiali**: l'elenco di partenza con un clic (16 articoli per un Comune, 17 siti di enti nazionali), gli articoli scelti (che cosa chiedono le persone e il link all'articolo su Normattiva, incollato così come lo si copia) o i siti uno per riga, e quante letture o ricerche può fare una conversazione e un giorno, con i valori predefiniti già inseriti. Spegnendo, le scelte restano salvate.

### Modifiche

- **Testi di legge: l'elenco di partenza per i Comuni ha 16 articoli.** Si aggiunge il diritto all'informazione ambientale (D.Lgs. 195/2005, art. 3), letto prima dell'accesso civico per le domande su aria, acqua, rifiuti e inquinamento.
- **Testi di legge: un articolo preso da una copia locale è detto in vigore alla data della copia,** non alla data della versione dell'intero atto.

### Correzioni

- **Testi di legge: una frase corretta su un articolo letto non viene più tolta per come ne riporta i numeri o nomina l'atto.** Per esempio «le due parti», «il regolamento anagrafico del 1989», un rinvio che l'articolo stesso fa a un altro articolo, o un atto citato con numero e anno da una pagina su cui la frase si basa.
- **Testi di legge: i decreti del Presidente del Consiglio dei ministri si leggono dalla loro pagina su Normattiva.**
