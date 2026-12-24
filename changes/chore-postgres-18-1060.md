### Changed

- **New installs with Docker Compose get PostgreSQL 18 with pgvector 1.0** (`install.sh`, `scripts/quickstart.sh`; it was
  PostgreSQL 16). An existing install changes nothing: its database stays on PostgreSQL 16, also when `install.sh` is run
  again. The guide has the commands that move one, with a copy to go back to: *A newer PostgreSQL* in
  `docs/operations.md`.

## Per i clienti
