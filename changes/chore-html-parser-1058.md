### Changed

- **The HTML parser and the web framework are up to date.** node-html-parser is 9.0.22 (it was 9.0.7), with the fixes
  the product adds to it, and hono is 4.13.27 (it was 4.13.23).
- **Pages with wrong HTML are read more as a browser shows them.** A heading ended by the tag of another level
  (`<h3>Title</h4>`) no longer takes the text after it into the title; a comment never closed is no longer read as
  text; a script or a style ended by `</script >`, with a space, no longer hides the rest of the page; a `</p>` without
  its `<p>` now separates the words before and after it. The text of such a page changes the next time it is read.

## Per i clienti
