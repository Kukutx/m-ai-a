### Fixes

- **Knowledge: a source is deleted at the first try also while it is being read.** The delete waits for the page being
  written, then takes the whole source; now and then it answered that the server was busy (`503`), and a second try was
  needed.

## Per i clienti

### Correzioni

- **Base di conoscenza:** una fonte si elimina al primo tentativo anche mentre si sta aggiornando.
