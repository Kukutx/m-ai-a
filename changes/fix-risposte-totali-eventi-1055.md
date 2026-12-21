### Before you upgrade

- **Website pages are read again at their next sync.** The page reader's version is 9 (a listing's table states its total, below): each website source reads all its pages again at its next sync instead of asking only for changes. Only a page whose text changes is cut and embedded again: a listing page with a table of five rows or more at its own address. Press «Sync now» on each website source right after the upgrade, as for version 8; when both land in one upgrade, pages are read once. Nothing to migrate.

### Fixes

- **«How many are there?» is answered from the site's lists.** Asked how many services, news items or events there are, answers said that the site states no total, or counted the few items the search returned. When a question asks how many (in the server's 13 languages), the search now also gives the model one passage with each list the visitor may read (each API source) and its number of published items, and for dated items how many are current or upcoming from today; a list whose last sync stopped at its page limit says «at least». The passage is added once per answer, after the passages found, and costs one query. The rules tell the model to give the total a source states («12 of 129 results» means 129), to count items itself only when it has the whole list, and never to say that there is no total when a source states one.
- **A listing's table states its total.** On a website whose catalogue is a long table, the answer depended on the rows a search returned. At a listing's own address (no filter, no search, not a later page, no pager on the page), a list-like table of five rows or more now gets one line where it starts with its number of rows and the counts of its grouping columns («Totale: 129 voci (Nome, Categoria). Per categoria: Tributi 12, …»), in the page's language. Tables that lay out a page, small tables and a table inside another are read as before.
- **A citation marker points at the page that says the fact.** An answer could put «[2]» after a sentence whose figures come from passage 5. A marker whose page does not support its sentence (by the share of the sentence's words that the page holds) now moves to the page that clearly does; a group of markers that names one supporting page stays as written, and a marker is never moved on a guess. The answer shown while it is written and the one stored are the same.
- **No article suggested for an off-topic question.** The «Articolo suggerito» of a topic that goes badly could be an outline about anything visitors asked, a fictional character included. The suggestion now knows what the organisation's sources are about and suggests nothing for a topic outside it, or for test questions, jokes and noise: the topic shows no article.
- **A greeting is not a question without an answer.** «ciao», «grazie mille» or «ok, thanks» found no passage and were listed among the questions without an answer. A message that is only a greeting, a thank-you, a goodbye or an acknowledgement is never counted as one.

## Per i clienti

### Prima di aggiornare

- **Le pagine dei siti sono rilette alla prossima sincronizzazione.** Come per le altre correzioni di questa versione, subito dopo l'aggiornamento premere «Sincronizza ora» su ogni fonte di tipo sito. Cambiano solo le pagine di elenco con una tabella.

### Correzioni

- **«Quanti sono?» ha una risposta.** Alla domanda «quanti servizi / notizie / eventi ci sono?» l'assistente rispondeva che il sito non riporta un totale, o contava i pochi elementi trovati. Ora conosce il numero di elementi pubblicati in ogni elenco del sito e, per gli eventi, quanti sono in corso o in programma da oggi.
- **Le tabelle di elenco riportano il loro totale.** Quando un catalogo è una tabella lunga, l'assistente ne legge il numero di righe e i conteggi per categoria, così la risposta non dipende dalle poche righe trovate.
- **Le citazioni indicano la pagina giusta.** Il numero di citazione dopo una frase rimanda alla pagina che riporta quei dati, non a un'altra pagina usata nella stessa risposta.
- **Nessun articolo suggerito per domande fuori tema.** In Analisi, un argomento estraneo all'ente, una prova o uno scherzo non porta più a un «Articolo suggerito».
- **Un saluto non è una domanda senza risposta.** «Ciao», «grazie» o «ok» non compaiono più tra le domande senza risposta.
