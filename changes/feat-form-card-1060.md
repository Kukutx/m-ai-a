### New

- **The types of a confirmation with fields.** `@m-ai-a/protocol` has `Form`, `Field`, `Accepts` and `FORM_LIMITS`, and
  the server can turn a tool's JSON Schema into fields and the fields back into the arguments that are sent, each value
  checked. Nothing uses them yet: every confirmation still comes as before, and API clients have nothing to change
  ([docs/api.md](docs/api.md#forms)).

### Fixes

- **A tool whose parameters lead back to themselves no longer ends the answer.** The call is refused, the model is told,
  and the answer goes on.

## Per i clienti
