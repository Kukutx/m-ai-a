### Changed
- **The side menu moves as one piece, in both consoles.** The pages, Help and the account card follow one another; nothing is held over the entries any more, and on a computer nothing in the menu scrolls by itself. Beside a long page the menu reaches the window's bottom, with the installation's frame on or off: no empty strip under the account card, and its parts keep their distances while the frame's band goes and comes back. In a window shorter than the menu it moves with the page: scrolling down, until the account card is at the window's bottom; scrolling up, until the first entry is at its top. A page shorter than the menu becomes as tall as the menu.
- **One menu in both consoles.** The new console's menu has the classic one's rows, gaps, text sizes and account card, so the same page is in the same place; with the frame on, a window 780 px high shows all of it. The two consoles use the same kind of icon for the same page: the classic one takes a new icon for Assistants, Audit log and Settings, the new one for Overview, Conversations, Insights, AI models, Knowledge, Quality tests, Widgets and Webhooks.
- **The account card shows the whole name, role and organization.** It grows with them instead of cutting them, in both consoles. In the new console it names the organization too, and for a sign-in with an admin key the key's name.
- **Away, on the role's line.** While a person is away the account card says so after their role («Agent · Away»), in the new console too, and the organization has a line of its own: switching between available and away no longer changes the card's height, so the menu above it stays still.
- **New console: an entry whose page is not there yet opens the classic console's page at once**, with a small sign beside it, instead of a page that says where to go. A page that is built takes its entry over by itself (`apps/console/README.md`). On the browser's own session, which both consoles share, the classic menu has «New console» beside Help: the way back.
- **New console: Help is in the menu,** and on a phone at the end of the bar at the top: the same questions, guide and answers as in the classic console, in a panel beside the page.
- **New console: the product's mark beside its name** when the installation has no logo of its own, as in the classic menu. On a phone the bar at the top shows the name alone, as the classic one: its second line was cut there, and is whole in the menu.
- **Phone, both consoles: a long name takes two lines in the bar at the top** instead of being cut after its first words.

### Fixes
- **Phone, classic console: «Help» stands at the end of the bar at the top,** no longer right after the name.
- **Classic console: an address that a person may not open, or that does not exist, opens their first page whole,** with that page's own address, entry in the menu and heading.
- **New console, phone:** the button that opens the menu is as large as a finger needs.
- **Classic console, larger text:** the line under the name in the menu goes on to a second line instead of being cut.
- **New console, accessibility of the menu.** It is a landmark of its own that holds the account card, each list has its group's name for screen readers, a long name (or one with a person's own text spacing) goes on to a second line instead of being cut, and on a phone the menu opens with the focus on the page open now.
- **Opening a page never scrolls it to show its entry in the menu.** Only the phone's drawer, which scrolls by itself, brings the entry into sight.

## Per i clienti

### Modifiche
- **Menu laterale più comodo.** Le voci del menu, «Aiuto» e il riquadro dell'account scorrono insieme alla pagina, senza parti fisse, barre di scorrimento o spazi vuoti in fondo.
- **Riquadro dell'account.** Mostra per intero nome, ruolo e organizzazione, anche quando sono lunghi. «Assente» compare accanto al ruolo.
- **Dal telefono.** Un nome lungo dell'organizzazione prende due righe nella barra in alto, e «Aiuto» sta alla fine della barra.
