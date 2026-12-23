### Changed

- **API: a file sent to the chat while the server is reading as many as it can is `429 busy`**, with `Retry-After`;
  it was `rate_limited`, which says that the visitor sent too much. In the results of `/sources/{id}/files` it has the
  code `busy` instead of `file_unreadable`.

### Fixes

- **A busy server is said as such, not blamed on the file or on the person.** An administrator who uploaded a PDF or
  Word file while every reading place was taken read that the file may be damaged or protected; both consoles now say
  that the server is busy and to try again. A visitor in the same moment read that they were sending too quickly; the
  widget now says that the assistant is busy.
- **A file sent to a person reaches them also when the server is too busy to read its text**: the person opens it. It
  was refused, on the website and on the channels.

## Per i clienti

### Correzioni

- **Caricamento dei file: se il server è occupato, ora viene detto.** Prima la console poteva indicare come danneggiato un file corretto, e al visitatore veniva detto che stava scrivendo troppo in fretta.
- **File inviati a un operatore: arrivano sempre**, anche nei momenti in cui il server non riesce a leggerne subito il testo.
