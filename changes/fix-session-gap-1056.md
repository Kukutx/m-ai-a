### Fixes

- **A tab left at «Sign in again» goes on by itself** when the same person has signed in to this browser again: looked at
  again, it closes the request and keeps the page and what was typed. Before, a tab whose request was refused between the
  end of the session and the new sign-in kept asking, although the browser was signed in. Another person's session is
  never taken, and nothing closes over a password being typed there. It concerns tabs that run on the browser's session
  (`CONSOLE_PREVIEW=true`, off by default). A sign-in made inside «Sign in again» of another tab counts for that tab
  only: the others keep asking.

## Per i clienti
