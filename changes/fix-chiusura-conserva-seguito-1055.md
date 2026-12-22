### Fixes

- **A visitor id that has ended is never counted with another one, also when its end comes at the same moment as a new id's first session.** Linking ids for **Answers used** now waits for the end of each id involved (the new one, the one before it and the first of the chain) and reads the chain again once it has them, so an end and a link at the same time never leave a link to, from or through the ended id.
