### Fixes

- **A wrong address shows a page, not an error for programs.** A person who opens an address that does not exist reads a
  short page in their language (Italian or English) with a link to the console's sign-in. Programs get the same JSON
  `404` as before, and so does everything under `/v1/`, `/auth/`, `/mcp` and the health and metrics paths.
- **`/demo/` and `/security/` open their pages.** With a final slash they answered `404`; they now redirect (`308`) to
  the address without it, query string included.

## Per i clienti

### Correzioni

- **Indirizzo sbagliato: una pagina leggibile.** Chi apre un indirizzo che non esiste legge una breve pagina in
  italiano o in inglese, con il collegamento all'accesso, invece di un messaggio tecnico.
- **La demo e la pagina sicurezza si aprono anche con la barra finale** nell'indirizzo.
