### Changed

- **The widget's loader is 121 bytes smaller, and does exactly what it did.** It refers to the page's window by one short name, takes the highest z-index from the theme code instead of writing it again, and checks own properties in a shorter form; the theme reads the z-index and the offsets, each from the embed option else the saved setting, through one helper. Its gzip size is unchanged (9,065 B with the hash allowance, of 9,113 B). This leaves room under the loader's raw budget (21,504 B) for the 1.0.55 changes that add to it.

## Per i clienti
