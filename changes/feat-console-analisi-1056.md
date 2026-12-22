### Changed

- **The new console (preview), Conversations and Insights after their look review.** The two pages share one filter bar:
  Insights' period is a select («Ultimi 30 giorni») like the site and the assistant, one height and one width for all,
  on one row from a tablet up; on a phone the period stays in sight and an icon button folds out the other two, as in
  Conversations. On a wide screen the search stops at a comfortable length.
- **The new console (preview): the export of the conversations covers the period you choose.** The window has
  **Periodo** (the last 24 hours, 7, 30, 90 or 365 days), which starts at the period the list shows, and says that the
  file has every site and assistant the person can see, whatever the list is filtered by; it always took the last 30
  days.
- **The new console (preview): Insights' cards are as tall as what they hold.** They stand in two even columns, so a
  short list no longer leaves an empty card beside a long one. Among the top questions, the tools and the guardrails the
  bar, the count and the button follow the name on one row. How «Risolte dall'assistente» is counted is behind «?» on
  its tile, in place of a sentence that repeated the figure. A suggested article shows its first two points, the rest
  behind **Mostra tutto**, and no word of the topics' table breaks inside. The analysis shown is the one of the period
  chosen; when only another period's exists, the card says so, as the classic console does.

### Fixes

- **The new console (preview): Insights knows what was already answered.** A gap, or an answer rated not helpful, that
  got a verified answer still offered «Scrivi la risposta» or «Correggi questa risposta» once the page was opened
  again. Those gaps are now folded under «Risolte (3)» with the date their answer was written, as in the classic
  console, and the card says how many open gaps it does not list; the rating says «Corretta il 22/12/2026, 10:30».
  A site or an assistant chosen in a shared address shows in the filters even when it was deleted since or is the only
  one, so it can be taken off; the page said «Tutti i siti» while it was filtered.
- **The new console (preview): an answer written for a question counts for that question.** «Scrivi la risposta» and
  «Correggi questa risposta» now save what the answer is for, as the classic console does: a gap goes to «Risolte» and
  a reply reads «Corretta il 22/12/2026, 10:30» even when the question was rewritten, which the window asks for. The
  assistants the question was asked in (or the one that gave the reply) are ticked, and the window says what happens
  when one is left out. Everyone who reads a conversation or Insights sees that a reply was corrected, and **Vedi la
  risposta** opens the answer.
- **The new console (preview): a verified answer is never replaced unseen.** When the question already had one, the
  window opened on the assistant's reply, or empty, and saving put that text in its place. It now opens on the answer
  that is there, and asks, its text in view, before it replaces one it did not show; one that someone else changed
  meanwhile is not overwritten. A visitor's message of several lines is one question, no longer the one of its first
  line («Buongiorno»).
- **The new console (preview): a request for a person says how it stands.** A request the team closed or took over
  still read «Operatore richiesto» in the warning colour; it is now «Richiesta risolta» or «In carico a Maria», the
  conversation says when and by whom, and an open request links to its page. «Correggi questa risposta» is only on
  replies the assistant wrote, not on fixed lines such as the one that says the request was passed on. A title cut in
  the list is whole on hover.
- **The new console (preview): small things in Conversations and Insights.** A share of 0 has no ring (it read as an
  empty radio button); an anonymous visitor is said to be so once; a title takes three lines on a phone; the count of
  the filtered list reads «2 conversazioni su 2»; a test case's phrases are «Frasi attese nella risposta (facoltativo)»;
  the warning on a visitor's words is the same in every window.
- **The new console (preview): Insights and the filters on a phone and a tablet.** With large text a figure's name, its
  «?» and its ring no longer run past the tile, and the figures of a row have one size; a question has the width of its
  row, with its count beside it and its buttons under it; «Aggiungi alle domande suggerite» is an icon on a phone; a
  filter with a long name is cut inside its chip, whose × stays in sight. When a save or a download fails, the window
  scrolls to the reason: on a phone it lay under the buttons, and nothing seemed to happen.

## Per i clienti
