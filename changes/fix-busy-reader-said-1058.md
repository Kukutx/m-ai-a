### Changed

- **API: a file sent to the chat while the server is reading as many as it can is `429 busy`**, with `Retry-After`;
  it was `rate_limited`, which says that the visitor sent too much. In the results of `/sources/{id}/files` it has the
  code `busy` instead of `file_unreadable`.

### Fixes

- **A busy server is said as such, not blamed on the file.** An administrator who uploaded a PDF or Word file while
  every reading place was taken read that the file may be damaged or protected; both consoles now say that the server
  is busy and to try again. A file whose reader ends with no answer is said to be unreadable, where it asked to try
  again for ever.
- **A file sent to a person reaches them also when the server is too busy to read its text**: the person opens it. It
  was refused, on the website and on the channels. To the assistant such a file is marked incomplete, not empty.

## Per i clienti

### Correzioni

- **Caricamento dei file: se il server è occupato, ora viene detto.** Prima la console poteva indicare come danneggiato un file corretto.
- **File inviati a un operatore: arrivano anche quando il server è occupato** e non riesce a leggerne subito il testo.
