### Changed
- **The side menu moves as one piece, in both consoles.** The pages, Help and the account card follow one another; nothing is held over the entries any more, and on a computer nothing in the menu scrolls by itself. Beside a long page the menu reaches the window's bottom, with the installation's frame on or off: no empty strip under the account card, and its parts keep their distances while the frame's band goes and comes back. In a window shorter than the menu it moves with the page: scrolling down, until the account card is at the window's bottom; scrolling up, until the first entry is at its top. A page shorter than the menu becomes as tall as the menu.
- **Inbox (classic console): it stays where it is while the menu goes by.** The list, the conversation, «Take over» and the reply box stay in the window at every place of the page's scroll bar; in the frame the footer comes after the menu's end.
- **Going from page to page nothing in the menu moves,** nor in the frame's band. The entry of the page open now is as tall as the others, the Inbox's entry as tall with a number as without (the number says «99+» at most; the tab's title keeps the full one), and the frame's box reaches the window's bottom on every page.
- **One menu in both consoles.** The new console's menu has the classic one's rows, gaps, text sizes and account card, so the same page is in the same place; its ground, the entry under the pointer and the entry of the page open now have the same colours, tokens of the theme. The same page has the same icon, drawn once for both (`packages/tokens/src/icons.ts`): Widgets is a browser window, Groups an office block, Assistants a robot, Audit log a written scroll and Settings a gear in both.
- **The account card shows the whole name, role and organization.** It grows with them instead of cutting them, in both consoles. In the new console it names the organization too, and for a sign-in with an admin key the key's name.
- **Away, on the role's line.** While a person is away the account card says so after their role («Agent · Away»), in the new console too, and the organization has a line of its own: switching between available and away no longer changes the card's height, so the menu above it stays still.
- **New console: an entry whose page is not there yet opens the classic console's page at once**, with a small sign beside it, instead of a page that says where to go. A page that is built takes its entry over by itself (`apps/console/README.md`). On the browser's own session, which both consoles share, the classic menu has «New console» beside Help: the way back.
- **New console: Help is in the menu,** and on a phone at the end of the bar at the top: the same questions, guide and answers as in the classic console, in a panel beside the page.
- **New console: the product's mark beside its name** when the installation has no logo of its own, as in the classic menu. On a phone the bar at the top shows the name alone, as the classic one: its second line was cut there, and is whole in the menu.
- **Phone, both consoles: a long name takes two lines in the bar at the top** instead of being cut after its first words.

### Fixes
- **Phone, classic console: «Help» stands at the end of the bar at the top,** no longer right after the name.
- **Classic console: an address that a person may not open, or that does not exist, opens their first page whole,** with that page's own address, entry in the menu and heading.
- **Phone, the button that opens the menu:** three lines in both consoles, and as large as a finger needs in the new one too.
- **Phone and narrow window, classic console: the open menu keeps the keyboard.** Tab no longer goes on into the page behind it and scrolls it. In a window made wider the menu closes by itself.
- **Phone, both consoles: Back closes the open menu** instead of leaving the page, where the browser tells the page of it (Chrome and the browsers built on it, on Android). Elsewhere Back changes the page, and the menu closes with it in the new console too.
- **Contrast themes, classic console:** the entry of the page open now is filled with the theme's highlight colour, as in the new console; its tint is not painted there.
- **Classic console, larger text:** the line under the name in the menu goes on to a second line instead of being cut, and with text beyond 125 % the menu widens with it: no word of the account card breaks. The entries' icons and the number of requests grow with the text, so the number is whole and stays in the menu.
- **New console, accessibility of the menu.** It is a landmark of its own that holds the account card, each list has its group's name for screen readers, a long name (or one with a person's own text spacing) goes on to a second line instead of being cut, and on a phone the menu opens with the focus on the page open now.
- **Tab while the page still moves,** after End, Page Down or the wheel: the page stops, and the entry with the focus is whole in sight, in both consoles.
- **Opening a page never scrolls it to show its entry in the menu.** Only the phone's drawer, which scrolls by itself, brings the entry into sight.

## Per i clienti

### Modifiche
- **Menu laterale più comodo.** Le voci del menu, «Aiuto» e il riquadro dell'account scorrono insieme alla pagina, senza parti fisse, barre di scorrimento o spazi vuoti in fondo.
- **Riquadro dell'account.** Mostra per intero nome, ruolo e organizzazione, anche quando sono lunghi. «Assente» compare accanto al ruolo.
- **Richieste all'operatore.** L'elenco, la conversazione e la casella di risposta restano sempre visibili mentre il menu scorre.
- **Dal telefono.** Un nome lungo dell'organizzazione prende due righe nella barra in alto, e «Aiuto» sta alla fine della barra.
