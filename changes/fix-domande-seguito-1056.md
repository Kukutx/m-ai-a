### Changed

- **The keyword search puts first the page that holds the question, not the one that repeats a word of it.** Two words
  such as "library hours" could give a page that says "hours" many times, or a long text full of articles, before the
  library's own page. Passages are now ordered by how much of the question they hold: what it is about counts in full,
  what it asks of it (hours, cost, documents…) half, words without a topic nothing, and a word in the page's title
  twice. A word is also searched in its other number ("orario" and "orari"). In every language; nothing to configure and
  nothing indexed again ([knowledge guide](docs/knowledge.md)).
  - A page that shares only words without a topic with the question is no longer found. In a question of several words,
    the other number of one of them is not enough: the words of "tassa di soggiorno" (tourist tax) do not find "Tasse
    universitarie" (university fees). A question of one word finds its other number: "tassa" finds that page.
  - A verified answer goes before a page for its question's words only when more than half of its question is asked: "Is
    the old town permit valid for motorbikes?" no longer answers "old town permit" in the page's place.

### Fixes

- **Short follow-ups about another service find its page when its title is long.** "And the library card?" after a
  question on another service found nothing when the page is titled "Request a card for loans at the library". A
  follow-up that names two or more things, all in such a title, from what it is to what it is for, and at least half of
  the title's own words, now goes to that page. A longer title ("Apply for a permit to drive and park in the old town
  centre" for "and the permit for the old town?") still finds nothing, and so may a follow-up that names a single thing
  ("and the refund?"): it can ask about the service before, and a page about another matter would be a wrong answer.
- **Follow-ups with "who" and a condition are read right.** "Who has to pay the waste tax if they are not resident?"
  asks who pays (in the languages with such a condition), and "who cannot request it?" stays on the service before.

## Per i clienti

### Modifiche

- **La ricerca per parole mette per prima la pagina che contiene di più di ciò che si chiede.** Con domande brevi come
  «orari biblioteca» poteva comparire prima una pagina che ripete la parola «orari», o un testo lungo che cita la
  biblioteca. Ora le parole nel titolo della pagina contano il doppio, e una parola vale anche al singolare o al plurale
  («orario» e «orari»). Non c'è nulla da impostare.

### Correzioni

- **Le domande brevi di seguito trovano più spesso le pagine con un titolo lungo.** Per esempio «e il permesso ZTL?» dopo
  una domanda su un altro servizio trova la pagina «Richiedere permesso di accesso ad area ZTL». Se la domanda può
  riferirsi a più servizi («e il rimborso?»), l'assistente continua a dire che non ha trovato nulla, invece di rispondere
  con la pagina di un altro servizio.
