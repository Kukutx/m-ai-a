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
  and permission. The entry with the folder's id becomes built: it opens the new page instead of «still in the
  classic console», and the console opens on the first built page a role may see.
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

## Checks

```sh
pnpm --filter "@m-ai-a/console^..." build
pnpm --filter @m-ai-a/console typecheck
pnpm --filter @m-ai-a/console test
pnpm -r build && pnpm exec playwright test --project=preview e2e/console-next-<id>.spec.js
```
