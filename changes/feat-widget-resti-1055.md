### Added

- **«New conversation» at the end of a conversation that is over.** Under the conversation, besides the menu, when the team closed the request for a person, when the visitor rated the last answer as helpful, or five minutes after a whole answer with nothing left open in it. It goes as soon as the visitor asks something else.
- **A trial: the chat opens again on a page of the site opened from it.** With the embed option `data-follow-links="true"` (or `MAiAConfig.followLinks: true`), a link to another page of the same site followed from the chat in the same tab opens the chat again on that page, with its conversation, within 30 seconds. Off by default. Not where the chat fills the screen (phones), where it would cover the page; not for links that open a new tab or go to another site. The React package does not pass the option yet.

### Changed

- **After the first answer the AI notice takes one short line.** "AI answers: check them · Privacy notice", in the widget's words; pressing it shows the site's full notice again. The site's own text is never cut. Browsers that cannot fold it show the full text as before.
- **On touch screens the suggested questions are one row that scrolls sideways.** The start screen takes one line for them, and the next question peeks in at the edge, which fades where more are hidden. With a mouse they wrap as before.

## Per i clienti

### Novità

- **«Nuova conversazione» alla fine di una conversazione conclusa.** Il pulsante compare sotto la conversazione, oltre che nel menu:
  - quando l'operatore ha chiuso la richiesta;
  - quando il visitatore ha valutato utile l'ultima risposta;
  - cinque minuti dopo una risposta completa.

  Sparisce appena il visitatore fa un'altra domanda.
- **In prova: la chat si riapre sulla pagina del sito aperta da un suo link.** Con l'opzione di incorporamento `data-follow-links="true"`, chi segue dalla chat un link verso un'altra pagina dello stesso sito ritrova la chat aperta, con la sua conversazione. Disattivata per impostazione predefinita, e mai sui telefoni, dove la chat coprirebbe la pagina.

### Modifiche

- **Dopo la prima risposta l'avviso sull'IA occupa una sola riga breve.** La riga dice «Risposte dell'IA: da verificare · Informativa privacy». Toccandola si legge di nuovo il testo completo del sito, che non viene mai tagliato.
- **Sui touch screen le domande suggerite stanno su una riga che scorre di lato.** Con il mouse vanno a capo come prima.
