### Fixes

- **A console's page no longer waits for the database to arrive.** It waited for the installation's theme, up to a minute with
  nothing on screen. It now waits a second at most and takes the theme last read (the default when none was read since the
  start). A read that fails no longer shows one page in the default theme.

## Per i clienti

### Correzioni

- **La pagina della console arriva subito anche quando il server è molto occupato**: prima poteva farsi attendere fino a un
  minuto.
