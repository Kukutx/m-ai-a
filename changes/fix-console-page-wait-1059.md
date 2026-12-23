### Fixes

- **The consoles open also while the database does not answer.** Their pages waited for the installation's theme, up to a
  minute with nothing on screen. They now wait a second at most and take the theme last read; the page then says itself
  that the server is busy. A read that fails no longer shows one page in the default theme.

## Per i clienti

### Correzioni

- **La console si apre anche quando il server è molto occupato**: prima la pagina poteva restare bianca fino a un minuto.
