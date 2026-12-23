### Changed

- **A new customer reads «Being activated» until its first owner is in**, no longer «Active» beside the notice that waits
  for them; the state filter finds them, and «Active» no longer lists them. Only what the provider's console shows: the
  state in the API stays `active`, and `GET /v1/platform/tenants?ownerInvitation=open` lists them.

## Per i clienti
