### Changed

- New console (preview): each page's code is downloaded when the page is first needed, and the other pages a person may open follow in the background once the first one is on screen, so moving between pages stays immediate. A page that cannot be downloaded (the connection dropped, or the server was upgraded while the tab was open) says so under its title, with a button to reload.
- New console, for developers: a page is one folder, `apps/console/src/pages/<id>/` with a `page.ts`, and its texts one file, `src/i18n/<lang>/<id>.json`; the menu, the addresses and the catalogues find them by themselves. How to add one: `apps/console/README.md`.
