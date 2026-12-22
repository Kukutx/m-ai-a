### Fixes

- **Tests: sessions ended under an open page.** Since 1.0.55 the classic console reads the Inbox's waiting count again once the inbox's stream opens and at each change, so that read can meet an ended session before the person's next click and ask to sign in again first (which is what the console should do). Four end-to-end tests ended a session and then clicked, expecting the click to be the first to meet it: «Sign in again» with another organization's key over a form, a page of the menu after «Sign in again» was closed, and two «Sign in again» tests in the sign-in spec. Like the three tests changed for this in 1.0.55, they now answer that read until the step under test, then let it through. The console's Help panel test waits for the question and the answer to arrive, within a bound, instead of a fixed pause.

## Per i clienti
