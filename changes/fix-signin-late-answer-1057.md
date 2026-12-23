### Fixes

- **Classic console: an answer that comes after Back to sign-in is dropped.** So it is after **Change account**, **Forgot
  password?**, another step or another sign-in, and when **Sign in again** is closed. Whoever leaves while the first code
  of a new authenticator app is checked, or while a first passkey is saved, may find it set up: they sign in with it, and
  **My account** makes new recovery codes.
- **Classic console: a right sign-in waits for a busy server.** Instead of an error, the page says that the server is not
  answering yet and goes on by itself as soon as it does, for up to two minutes.

## Per i clienti

### Correzioni

- **Dopo «Torna all'accesso» la pagina resta sull'accesso**, anche quando una risposta arriva in ritardo. Chi la lascia mentre si controlla il primo codice di una nuova app di autenticazione, o mentre si salva la prima passkey, può trovarla già configurata: accede con quella e può creare nuovi codici di recupero in **Il mio account**.
- **L'accesso aspetta un server occupato**: invece di un errore, la pagina dice che il server non risponde ancora e continua da sola appena risponde.
