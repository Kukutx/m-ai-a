### Before you upgrade

- `WIDGET_MASCOT_*` addresses with a user name or password, or on port 0, are now refused at start, naming the setting: they would be published to every site, and browsers do not load such pictures.

### Fixes

- **A mark in the site's colour stays visible in the dark theme.** A header mark, a mark beside the answers or a welcome picture made to take the site's colour is drawn in the accent made readable on the panel (3:1 or more), in both themes; a dark brand colour no longer nearly vanishes on the dark panel. Light theme: unchanged for brand colours that already reach 3:1 on white.
- **A welcome picture refused at once leaves no empty space.** A picture that a site's rules refuse, or that is missing, fails while the panel opens: it is left out, as before 1.0.55. One that fails later, while the visitor reads, still keeps its room so nothing moves.
- The website integration guide and `docs/configuration.md` say that every picture in the site's colour (header, beside the answers, welcome message) needs `data:` in `img-src` and `Access-Control-Allow-Origin`, not only the header mark.

## Per i clienti

### Correzioni

- **Il marchio nel colore del sito resta visibile con il tema scuro.** Il marchio nell'intestazione, quello accanto alle risposte e l'immagine di benvenuto che prendono il colore del sito sono disegnati in una tonalità leggibile sullo sfondo della chat, anche con il tema scuro.
- **Un'immagine di benvenuto bloccata subito non lascia uno spazio vuoto.** Se il sito la blocca o il file manca, l'immagine viene tralasciata e il saluto resta in alto.
