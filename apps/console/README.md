# The new console (`apps/console`)

The admin console in React (TanStack Router and Query, the kit in `packages/ui`), served by the server at `/console/`
while `CONSOLE_PREVIEW` is on ([configuration](../../docs/configuration.md)). Its look and components:
[DESIGN.md](DESIGN.md). How its texts are written: [console texts](../../docs/console-texts.md).

## Adding a page

A page is one folder, `src/pages/<id>/`, and edits no shared file. `<id>` is its address (`/console/<id>`) and its id
in the menu.

| File | What it holds |
|---|---|
| `src/pages/<id>/page.ts` | `export default { load } satisfies PageEntry`: how to download the page's component |
| `src/pages/<id>/*.tsx`, `*.ts` | the page's component and everything only it uses |
| `src/i18n/it/<id>.json` | its Italian texts, English as the key; none if it only uses words that are already in a catalogue |
| `e2e/console-next-<id>.spec.js` | its browser test (the `preview` project) |

The rest follows by itself:

- **Menu.** `src/shell/nav.ts` already lists every page of the classic console, in its order, with its title, icon
  and permission. The entry with the folder's id becomes built: it opens the new page instead of the classic
  console's, and the console opens on the first built page a role may see.
- **Address.** `src/router.tsx` opens it at `/console/<id>` for the roles with that permission. Its code is downloaded
  when it is first opened; once a page is on screen, the other pages the person may open are downloaded in the
  background. A download that fails shows under the page's title, with a button to reload (`src/pages/PageLoader.tsx`).
- **Links.** `PageLink` (`src/links.tsx`) sends links to it here instead of the classic console.
- **Texts.** `src/i18n/index.ts` reads every `src/i18n/<lang>/*.json`. A key lives in one file only: a word the menu
  or another page already has (its title, «Save», «Try again») is used as it is, not added again. Words every page
  uses go in `shared.json`, appended.

An example, `src/pages/hours/`:

```ts
// page.ts
import type { PageEntry } from "../registry";

export default { load: () => import("./HoursPage").then((m) => m.HoursPage) } satisfies PageEntry;
```

```tsx
// HoursPage.tsx
import { useI18n } from "@m-ai-a/ui/i18n";
import { PageHeading } from "../../shell/PageHeading";

export function HoursPage() {
  const { t } = useI18n();
  // "Operator hours" is the menu's title, already in a catalogue; the description is the page's own text.
  return <PageHeading title={t("Operator hours")} description={t("When people of the team answer visitors.")} />;
}
```

```json
// src/i18n/it/hours.json
{
  "When people of the team answer visitors.": "Quando le persone del team rispondono ai visitatori."
}
```

A page that is not in the menu, opened from another page (as the account page is from the account menu), says so in
its `page.ts`, with the title, icon and permission the menu would have given it:

```ts
import { msg } from "@m-ai-a/ui/i18n";
import { MessageSquareText } from "lucide-react";
import type { PageEntry } from "../registry";

export default {
  load: () => import("./RepliesPage").then((m) => m.RepliesPage),
  outsideMenu: { title: msg("Quick replies"), icon: MessageSquareText, perm: "conversations:read" },
} satisfies PageEntry;
```

What the tests check:

- `test/registry.test.tsx`: a page's folder is its address in lower case (letters, digits, single hyphens); it is in
  the menu or says `outsideMenu`, not both; it does not take an address the router already has (`gallery`, and
  `platform` for the platform area).
- `test/catalog.test.ts`: every text the code shows has its Italian, no key is in two files, no entry is unused, and
  no colour, size or font is written outside the tokens.

A page reads its address's parameters with `useSearch({ strict: false })`; `?days=` (the period of a page with
figures) is checked by the route (`src/period.ts`).

## When reading again fails

What is on the screen stays, with what is being written in it: a page or a dialog says a query's error only when it has
nothing to show (`isError && !data`, never `isError` alone), and a list with «Load more» says a refused page beside its
button. The server's own 403 or 404 drops what was read (`queryCache`, `src/live/keep.ts`), so the error shows then too.

## Pages that keep up by themselves

A page that shows what visitors do says so with `useKept` (`src/live/keep.ts`): how to read again what it shows, which
events of the inbox's stream concern it, and how often to look besides. The rest is the same for every page: one round at
a time, nothing while the tab is hidden or a press is on its way, one reading when it is seen again, waits that grow
while the server refuses. Conversations, an open conversation and Overview use it.

- Whether it is on is said by the data (`standingOf`), never by the query's status: a page left open goes on after a failure
  of any kind, and one that could not be read as it opened is asked again (`useAgain` for a card beside the page's own
  reading, whenever it failed). Only the server's own 401, 403 or 404 ends it.
- Between the answer and the drawing, the reading waits for `still()`: nothing moves under a press that began meanwhile.
- When a person's sites change, `session.tsx` (`readAgain`) reads again or drops every query. What a page keeps in its own
  state besides (a question in an open dialog) is the page's to drop: `useSees` changes with it. A page that goes on showing
  its last answer while another period or other filters are read uses `useLastShown`, not the library's
  `keepPreviousData`, which brings back what was dropped.
- The tabs of a person share one stream (`src/live/inbox.ts`), those of the classic console too: the name of the lock and
  of the channel and what is said on it are the same as in `static/admin/lib/waiting.js`. Change them in both, and so that
  a tab of the version before still understands.
- What was read is put in the page's own query (`setQueryData`), never read again with `refetch`: a failure leaves the page as
  it is, and no «loading» state comes back.
- Rows come and go only while nobody is at them (`handAt`), and the line being read stays where it is (`holdLine`), both in
  `src/live/hand.ts`.

## Checks

```sh
pnpm --filter "@m-ai-a/console^..." build
pnpm --filter @m-ai-a/console typecheck
pnpm --filter @m-ai-a/console test
pnpm -r build && pnpm exec playwright test --project=preview e2e/console-next-<id>.spec.js
```
