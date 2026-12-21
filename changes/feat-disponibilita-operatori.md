### Before you upgrade

- **Migration 095** adds one empty column, `console_users.away_since` (nullable, no default); nothing existing changes. The lock on `console_users` is waited for at most 5 seconds (then nothing changes and the server stops, to be started again). Rolling back leaves it unused: everyone who answers counts as available again, and whoever was away is away again after upgrading once more.

### New

- **The start screen says whether someone from the team answers now.** With **Operator hours** set and the handoff on, the widget's start screen shows the way to a person as a card: its name (the handoff's label, else «Talk to a person») and under it what the person button says, «Someone from the team is available now.», until when, or when the team is back («The team is back tomorrow at 8:30.»), with a green or grey dot. A tap asks for a person, as the person button does (with the card first when the assistant asks before passing a request on). The card goes once a request is made, also from another tab, and while a person answers; with the help-centre tabs it is on **Home**, under **Ask a question**. Its state is the one the request and the offer of a person use, so the widget never offers a person who is not there. Without hours, or with the handoff off, nothing changes. The chat UI grows by 2,345 B (468 B gzip); the loader is unchanged.
- **Available or away, in the Inbox.** People who answer requests (owners, admins, agents) have an **Available** switch first at the bottom of the Inbox's left column. Off, they do not count as online for visitors, for the general queue or for their groups: while nobody else who answers is, visitors read that nobody from the team is available and are offered no person, as when nobody has the console open. They still see and answer requests and still get alerts. The state is the person's, kept on the server: it follows them to every device and stays after signing out, until they switch it back. Each change is in the audit log as «Available or away: save». API: `GET`, `PUT /v1/admin/me/presence` `{ away }` (`{ answers, away, awaySince, team }`); a role that does not answer gets 403 `cannot_answer`, an admin key 403 `console_user_only`.
- **Operator hours says what visitors are told.** Within the hours, with nobody who answers online and available, the page says that visitors read that nobody is available, instead of «Someone from the team is available.». `GET` and `PUT /v1/admin/operator-hours` add `visitors`: the state visitors get, the schedule with who is online (null without hours).

### Changed

- **The texts on hours for visitors follow the assistant's form of address.** A request outside the hours, or within them with nobody online, reads its texts (passed on, when the team is back, nobody available) in the assistant's form of address, so a language's texts in its other form (the Italian «Lei») reach visitors of an assistant set to it.

## Per i clienti

### Novità

- **La schermata iniziale dice se c'è un operatore disponibile.** Con gli orari degli operatori impostati, all'apertura della chat i visitatori vedono subito se una persona del team è disponibile ora o quando il team torna («Il team torna domani alle 8:30.»), e con un tocco possono chiedere di parlarle. La chat non propone mai una persona quando non c'è nessuno.
- **Disponibile o assente.** In **Richieste all'operatore** chi risponde alle richieste ha l'interruttore **Disponibile**: spento, per i visitatori non risulta disponibile, ma continua a vedere le richieste, a rispondere e a ricevere gli avvisi. Lo stato resta finché non lo si cambia, anche sugli altri dispositivi.
- **Orari degli operatori** indica quando, negli orari, nessuno è collegato e disponibile, e quindi i visitatori leggono che al momento non c'è nessuno.
