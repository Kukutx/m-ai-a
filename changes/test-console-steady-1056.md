### Changed

- **A browser test watches every page of the console over time.** `e2e/console-steady.spec.js` opens each page of the
  menu, an assistant, a widget, a conversation and an open request in every tab of the Inbox, and reads the box of every
  element on every frame (`e2e/steady.js`): at window widths from 700 to 2576 px, in small steps where a page measures
  its own layout, and then left alone while the page reads again. A page that keeps moving fails the test with its
  widths, the element and its boxes. The Inbox and the other pages are tests of their own, so none is long. In Italian
  and English, with the installation's frame on and off, with scroll bars shown and hidden. Tests only: nothing changes
  in the product.

## Per i clienti
