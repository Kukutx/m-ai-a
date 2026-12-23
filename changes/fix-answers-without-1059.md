### Before you upgrade

- **Insights count more questions without an answer from this release on.** An answer that cites a page but opens by
  saying that the sources lack what was asked now counts as one, so *Questions without an answer* and *Knowledge gaps*
  go up and *Resolved by the assistant* goes down. Counts already stored are not worked out again: a period that spans
  the upgrade mixes both. A quality test case with no checks follows the same rule, so it can fail where it passed.

### Changed

- **The office sees the questions its sources could not answer, also when the answer cites a page.** «The sources do
  not say how to apply; page [1] says who the service is for» is now a question without an answer. Only the opening of
  the answer is read, in the thirteen languages the server has texts for, and no model is called. An answer that gives
  what was asked and adds that a detail is missing, or whom to ask for other cases, is still an answer, and so is one
  taken from an official website or a verified answer. So is one where nothing is there to name («the page gives no
  deadline: applications are open all year»), and a question about the visitor's own case, which no page could hold,
  is not counted. Both consoles say the three cases next to *Knowledge gaps*, and a quality test that fails for this
  says that the answer cites a page but the sources do not have what was asked. When the opening is unclear, nothing
  is counted, so the list is longer than before but not complete: a gap worded in an unusual way is still missed.
- **«Nothing found» speaks of sources and of the organisation in every language.** English, French, German, Spanish,
  Portuguese, Japanese and Chinese still said "documentation" and "support team", and the widget's search step said
  "knowledge base". They now read like Italian: the sources, the site's information, and the organisation or, for a
  public administration, the relevant office.
- **Who answers after a hand-off is called "Operator", not "Support team".** This is the default in English, and its
  like in German, French, Spanish, Portuguese, Japanese and Arabic, for an assistant without a *Team name people see*
  and a person without a name of their own. It is the word the widget already uses. A name you set is not changed, nor
  is the name on conversations already taken.

### Fixes

- **A quoted passage ends where a sentence does.** Answers that only quote the sources stopped at any full stop, so at
  «ai sensi dell'art.», or in the middle of a sentence. They now stop at a real end of sentence, going a little past
  the usual length when it is near, or at the end of a list's item, also when the items have no full stop.
  Abbreviations, titles, numbered lists and dates are told apart by rules, in every language of the server. Only a
  text with no such end nearby is still cut between two words.

## Per i clienti

### Prima di aggiornare

- **Da questa versione Analisi conta più domande senza risposta.** Una risposta che cita una pagina ma si apre dicendo
  che le fonti non contengono quanto chiesto ora vale come domanda senza risposta: *Domande senza risposta* e *Lacune
  nei contenuti* aumentano, le conversazioni risolte dall'assistente diminuiscono. I conteggi già salvati non vengono
  ricalcolati: un periodo a cavallo dell'aggiornamento li contiene entrambi. Le domande di prova senza controlli
  seguono la stessa regola e possono non essere più superate.

### Modifiche

- **L'ufficio vede le domande a cui le sue fonti non rispondono, anche quando la risposta cita una pagina.** Una
  risposta che dà quanto chiesto e aggiunge che manca un dettaglio, o a chi rivolgersi per altri casi, resta una
  risposta. Lo stesso vale quando non c'è nulla da indicare («la pagina non riporta scadenze: le domande si accettano
  tutto l'anno»). Nel dubbio non viene contato nulla: l'elenco è più ampio di prima ma non completo, e una lacuna
  detta in modo insolito può ancora sfuggire.
- **«Nessun risultato» parla di fonti e di ufficio in tutte le lingue.** In inglese, francese, tedesco, spagnolo,
  portoghese, giapponese e cinese il testo citava ancora «documentazione» e «assistenza». Nelle stesse lingue la riga
  che il widget mostra durante la ricerca parla delle informazioni del sito, non più di una «base di conoscenza».
- **Chi risponde dopo l'inoltro si presenta come «Operatore» anche nelle altre lingue**, se non è stato impostato un
  nome. In inglese, per esempio, compariva «Support team». I nomi impostati da voi non cambiano.

### Correzioni

- **Le citazioni finiscono a fine frase.** Le risposte che riportano solo i testi delle fonti non si fermano più dopo
  «ai sensi dell'art.» o a metà di una frase.
