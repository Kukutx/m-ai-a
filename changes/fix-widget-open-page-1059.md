### Fixes

- **The chat opens also on a page that was open before the server was upgraded**, where the new version replaces the old one's
  files (Docker, Helm, a package unpacked in place of the old one). The page's loader asks for the chat's file by the name it had in its version, only when the visitor
  opens the chat: the server no longer had it, and the button did nothing until a reload. It now gives today's file, with
  `no-cache`; the same goes for the file of the button's styles. It holds from the upgrade to this version on: after going back
  to an earlier one, such a page still needs a reload.
- **The deployment check (`scripts/smoke.mjs`) says when a cache still serves an old `loader.js`**, by the name of the chat's file it
  asks for: that file now answers, so the check alone would have passed.

## Per i clienti

### Correzioni

- **La chat si apre anche nelle pagine già aperte prima di un aggiornamento.** Con alcune installazioni il pulsante non
  rispondeva finché non si ricaricava la pagina.
