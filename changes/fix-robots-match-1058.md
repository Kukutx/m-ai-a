### Fixes

- Matching one address with a site's robots.txt has an upper bound: the characters of its rules with a `*` times those of the
  address, at most 400 million (50 KiB of such rules and an address of 7,800 characters). Past it the address counts as closed.

## Per i clienti
