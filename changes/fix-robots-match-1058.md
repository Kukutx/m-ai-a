### Fixes

- Matching one address with a site's robots.txt reads at most 20 million characters. Past that (ten thousand rules with a `*`
  and an address of over 2,000 characters) the address counts as closed.

## Per i clienti
