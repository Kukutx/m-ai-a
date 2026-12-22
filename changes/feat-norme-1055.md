### New

- **Law texts: a follow-up keeps the law the last answer relied on.** When the previous answer cited articles read from Normattiva and the question is a follow-up of it («e se pago dopo?», «e quanto tempo ho?»: a short question, as the search reads one), it gets them again among its sources, read as they are in force today, with the commi read for that answer (at most three articles): the model answers from the same article instead of from memory, and its sentences pass the answer check without a new read. The model is told what the tool says of each (it only amends other acts, commi repealed or not read, how many commi it has) and of one now repealed, not found or not read in time, as information for that topic: another question reads the right article with the tool. Citations of an article read in part carry its commi (`commi`). An article read in the day comes from the server's cache, whatever commi are asked; the answer waits at most 3 seconds for the first and one queue gap (2 seconds) more for each other one, while the question is searched. In widget runs these reads take no limit (they were counted when first read); they are not passages found (`source_count`, Insights). Single answers (previews, quality tests) given a history do the same with the article links in its answers, and take those reads from the answer's limit and their own day's count. Details: [tools](docs/tools.md#national-law-texts).

- **Console: national laws and official websites in the assistant form.** Under **Knowledge**, **National laws** and **Official websites** switch `lawSources` and `officialSources` on and off without the API: the starter list (16 articles for a Comune, 17 websites of national bodies) in one click, the articles chosen (what people ask and the article's link on Normattiva, pasted as copied: the form keeps its identifier) or the websites one per line, and how many readings or searches a conversation and a day may use, with the defaults filled in. What a part needs shows while it is on; turned off, its choices are kept. Italian, English and Chinese.

### Changed

- **Law texts: the starting list for a Comune has 16 articles.** `MUNICIPAL_LAW_ARTICLES` adds the right to environmental information (D.Lgs. 195/2005, art. 3), listed before the general right of access so that it is read first for questions on air, water, waste and pollution.
- **Law texts: requests to Normattiva wait their turn, one queue per tenant.** They stay at least 2 seconds apart; the tenants take turns and visitors come before previews and quality tests, so one busy tenant or a quality-test run never holds the others' places. A request whose answer is stopped leaves its queue at once, and one that would wait more than 12 seconds for its turn is not queued: the model is told the text could not be read now, and a read that never reached Normattiva is given back to the conversation's and the day's limits. One call of the tool reads its articles together, in at most 20 seconds: an act and robots.txt are asked once for all of them, and after the API fails the reads waiting their turn go to the article's page without asking it again.
- **Law texts: an article from a local copy is said in force on the day of the copy.** The date in a collection file's name is the whole act's version, not the article's: the answer no longer gives it as the date the article is in force since.

### Fixes

- **Law texts: decrees of the President of the Council of Ministers are read from their page.** The open-data API refuses their addresses, as it does those of decrees of the President of the Republic; a refusal no longer pauses the API for everyone.
- **Law texts: an article page whose blocks never end, or are nested, is read in linear time.** Each comma ends at its end or where the next comma starts.

## Per i clienti

### Novità

- **Testi di legge: la domanda successiva tiene la norma della risposta precedente.** Se l'ultima risposta si basava su un articolo letto da Normattiva, alla domanda che segue («e se pago dopo?», «e quanto tempo ho?») l'assistente ha di nuovo quell'articolo nel testo in vigore oggi, con le stesse parti lette prima, e risponde da lì senza consumare le letture della conversazione; una domanda su un altro argomento legge l'articolo giusto.

- **Console: leggi nazionali e siti ufficiali nella scheda dell'assistente.** In **Assistenti** → **Modifica** → **Base di conoscenza** si accendono e si spengono **Leggi nazionali** (Normattiva) e **Siti ufficiali**: l'elenco di partenza con un clic (16 articoli per un Comune, 17 siti di enti nazionali), gli articoli scelti (che cosa chiedono le persone e il link all'articolo su Normattiva, incollato così come lo si copia) o i siti uno per riga, e quante letture o ricerche può fare una conversazione e un giorno, con i valori predefiniti già inseriti. Spegnendo, le scelte restano salvate.

### Modifiche

- **Testi di legge: l'elenco di partenza per i Comuni ha 16 articoli.** Si aggiunge il diritto all'informazione ambientale (D.Lgs. 195/2005, art. 3), letto prima dell'accesso civico per le domande su aria, acqua, rifiuti e inquinamento.
- **Testi di legge: un articolo preso da una copia locale è detto in vigore alla data della copia,** non alla data della versione dell'intero atto.

### Correzioni

- **Testi di legge: i decreti del Presidente del Consiglio dei ministri si leggono dalla loro pagina su Normattiva.**
