### Fixes

- **Citation markers after a dash or a parenthesis show while the answer is written as they are stored.** In an answer with a run of markers joined by dashes that starts with a number naming no source («… [21] - [10] - [9] - … - [20]»), or with a group in parentheses next to another group («… ([9]) [2]», «… [1] ([13], [14], …)»), the text shown while it was written could show other numbers for those markers than the answer stored and shown once complete. For these runs the two now agree; the stored answer is unchanged. One known case remains: a group read as a link's label («[25, 20][11-13]») can still show other numbers while it is written. The table totals' rules are each covered by a test of their own, and a condition that could never change the result was taken out.

## Per i clienti

### Correzioni

- **I numeri delle citazioni non cambiano a fine risposta.** In rari casi, con più citazioni separate da trattini o tra parentesi, un numero mostrato mentre la risposta veniva scritta cambiava quando la risposta era completa. In questi casi ora resta lo stesso.
