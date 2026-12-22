### Changed

- **The widget's loader is 86 bytes smaller, and does exactly what it did.** It refers to the page's window by one short name and takes the highest z-index from the theme code instead of writing it again; the theme reads the z-index and the offsets, each from the embed option else the saved setting, through one helper. Gzip with the hash allowance stays at 9,066 B (9,065 before; budget 9,113 B). This leaves room under the loader's raw budget (21,504 B) for the 1.0.55 changes that add to it.

## Per i clienti
