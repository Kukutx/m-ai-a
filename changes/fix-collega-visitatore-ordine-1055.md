### Fixes

- **Two new sessions of the same visitor at the same moment no longer fail with a busy answer now and then.** When the chain of ids for **Answers used** moved while a new id was being linked, the link waited for one more id out of the usual order and could get stuck on another link; the database then ended one of them and that session start answered busy. Now the link takes that id only when it is free, and otherwise is simply not made (it only counts visitors once; nothing is shown or kept from it).
