### Changed

- **Files and pages: long texts read faster.** API sources and the law site's articles too.
- **Files and pages are read apart from the server, with a time limit.** It is the one PDF and Word files already had: 30 seconds for a visitor's file, 3 minutes for knowledge; a text over it is refused with the same message («the file took too long to read»). No size limit changes. Reading takes up to 1 GiB of heap. Nothing to set.
- **A Markdown file whose front matter leaves the title empty** (nothing after `title:`, or only quotes) gets its title from its first heading, or its name, as a file without that line does.

### Fixes

- **A static file replaced while the server reads it** is no longer kept with the previous file's `ETag`.
- **The console opens a test set by its id.**
- **A file with a % in its name** («sconto 20%.txt») is read.

## Per i clienti

### Modifiche

- **La lettura di testi molto lunghi è più rapida.** Vale per i file caricati, le pagine dei siti e le altre fonti.

### Correzioni

- **Si legge anche un file con un % nel nome** («sconto 20%.txt»).
