### New

- **The types of a confirmation with fields.** `@m-ai-a/protocol` has `Form`, `Field`, `Accepts` and `FORM_LIMITS`, and
  the server can turn a tool's JSON Schema into fields and the fields back into the arguments that are sent, each value
  checked. Nothing uses them yet: every confirmation still comes as before, and API clients have nothing to change
  ([docs/api.md](docs/api.md#forms)).

### Fixes

- **A tool whose parameters cannot be checked no longer ends the answer.** When they lead back to themselves, or have a
  value that no message can name, the call is refused, the model is told, and the answer goes on.
- **Type, lengths, amounts, patterns and fixed values beside a `$ref` in a tool's parameters count.** Since JSON Schema
  2019-09 they hold together with those of the definition the reference names; until now only the definition's did.

## Per i clienti
