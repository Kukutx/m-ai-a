### Fixes

- **A conversation's channel texts are paged like the other lists**: `nextCursor` of
  `GET /v1/admin/conversations/{id}/channel` is the last item's id. Pass it back as it is, as before.
- **An answer sent on WhatsApp or Telegram keeps no signs of its Markdown.** A bold with an italic in it (`**the *red* card**`)
  went out with its stars, a link with a title with its brackets, and a table with short dashes (`:-:`) or without bars at its
  sides with its line of dashes. A star that marks a note stays a star: «22 €\*, 30 €\*» became «22 €\_, 30 €\_».

## Per i clienti

### Correzioni

- **Su WhatsApp e Telegram le risposte non mostrano più asterischi, parentesi quadre o righe di trattini rimasti dalla
  formattazione**, e gli asterischi che rimandano a una nota («22 €*») restano al loro posto.
