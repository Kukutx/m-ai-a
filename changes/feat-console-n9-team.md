### New

- **New console (preview): Team and sign-in.** Everything the classic page does, with each action saying what it does before it is taken and what was done after: invite a person (with their role, explained, and the sites they work on), change a role, choose sites, make a set-password link, reset two-step verification, unlock a held sign-in, disable, enable and remove; single sign-on and whether passwords are allowed. A set-password link no longer ends the one sent before without a word: the dialog says which link stops working and until when it would have worked, and each row says whose invitation or reset link still works, and until when. From six people on, a search finds a person by name or e-mail, accents and case aside. A change saved by someone else meanwhile is not overwritten: the dialog says so and keeps your choice to save again.

### Changed

- **API: the team list says whose set-password link still works.** `GET /v1/admin/users` gives each person `passwordLink`: `{ purpose: "invite" | "reset", expiresAt }` while their last link is unused and unexpired, else `null`. Never the link itself.

## Per i clienti
