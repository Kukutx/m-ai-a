# The new console: notes for its designer

The new console is built from [shadcn/ui](https://ui.shadcn.com) components as they come (style "new-york", Radix
primitives, Tailwind CSS 4, Lucide icons). Tonight's look is shadcn's neutral theme with the product's blue accent: a
starting point, meant to be replaced by your design without rewriting screens.

## Where the look lives

One file holds every colour, the radius and the fonts: [`packages/tokens/src/console.ts`](../../packages/tokens/src/console.ts).

```
packages/tokens/src/console.ts   (data: light and dark colours, radius, fonts)
        │  pnpm --filter @m-ai-a/tokens generate
        ▼
packages/tokens/generated/console.css   (CSS variables + the Tailwind theme; never edited by hand)
        ▼
components use Tailwind names only: bg-primary, text-muted-foreground, border-input, rounded-md, font-sans …
```

No component writes a colour, a radius or a font of its own; a test fails if one does (`apps/console/test/catalog.test.ts`).
So a new design is a change of values in that one file, plus layout changes in the screens where the design asks for them.

## From a Figma or shadcn theme to the tokens

shadcn themes (the shadcn Figma kits, the theme builders on ui.shadcn.com or tweakcn) use the same variable names the
tokens use. Copy each value across, light into `consoleLight` and dark into `consoleDark`, as hex (`#1d4ed8`):

| Figma / shadcn variable | What it colours here |
|---|---|
| `background`, `foreground` | the page and its text |
| `card`, `card-foreground` | panels, the sign-in card, table frames |
| `popover`, `popover-foreground` | menus |
| `primary`, `primary-foreground` | main buttons, links, the active state; **the organisation's own colour replaces it** |
| `secondary`, `secondary-foreground` | secondary buttons, step numbers |
| `muted`, `muted-foreground` | quiet surfaces; hints and secondary text |
| `accent`, `accent-foreground` | hover and selected rows of menus (a quiet surface, not the brand colour) |
| `destructive` | errors and dangerous actions |
| `border` | dividers |
| `input` | the border of fields and checkboxes |
| `ring` | the focus ring |
| `sidebar`, `sidebar-*` | the side menu |
| `radius` (`consoleShape`) | the base radius; `rounded-sm/md/lg/xl` derive from it |
| `fontSans`, `fontMono` (`consoleShape`) | type; the system's own fonts today |

Then run `pnpm --filter @m-ai-a/tokens generate` and `pnpm --filter @m-ai-a/tokens test`.

## What the design keeps, whatever it looks like

- **Contrast, WCAG 2.2 AA, tested on every pair:** text 4.5:1 on its background; the border of a field and the focus
  ring 3:1. shadcn's own neutral theme misses this in two places, which is why `muted-foreground` and `input` differ
  from it today. A theme below AA fails the test with the pair and its ratio.
- **The organisation's colour:** each organisation can set an accent colour (Settings, branding). It replaces
  `primary` and `ring` at run time, darkened or lightened until it stays readable as text, as a button and as a
  button under the pointer (shadcn draws it at 90 % then). The product's own `primary` goes through the same rule
  (`packages/tokens/src/accent.ts`), so a slightly different shade may come out than the one written. Design with any
  primary colour in mind.
- **Keyboard focus you can see:** a 2 px line in the `ring` colour around the focused control
  (`packages/ui/src/styles.css`), because shadcn's own ring, the ring colour at 50 %, is about 2.3:1 on white. A
  design may change how focus looks, as long as it stays at 3:1 against what is around it.
- **Light, dark and the system's choice,** chosen by each person.
- **The person's text size:** every size is in `rem`; screens are checked at 130 % text on a phone (390 × 844) and on a
  laptop (1366 × 768).
- **Fonts ship with the console** or are the system's: nothing is loaded from another site (the page rule forbids it).
- **Formal and calm** (public administration): no gradients, glows, mascots or emoji in the interface.

## Screens and where they live

| Screen | File |
|---|---|
| Sign-in (e-mail and password, single sign-on, admin key, forgot password) | `src/signin/SignIn.tsx` |
| Frame of every sign-in step (brand, card, language and theme, help) | `src/signin/AuthLayout.tsx` |
| Two-step verification: code, recovery code | `src/signin/SignIn.tsx` (`SecondFactorStep`), `src/signin/CodeField.tsx` |
| Set up the authenticator app (QR code, key, code) | `src/signin/TotpEnrolment.tsx` |
| Recovery codes, shown once | `src/signin/RecoveryCodes.tsx` |
| The frame of the console: side menu by category, drawer on phones, account menu | `src/shell/AppShell.tsx`, menu entries in `src/shell/nav.ts` |
| Page title and description | `src/shell/PageHeading.tsx` |
| Widgets (read-only list; cards on phones, a table on computers) | `src/pages/WidgetsPage.tsx` |
| A page not moved yet ("still in the classic console"), page not found | `src/pages/ClassicPage.tsx` |

The components themselves are in `packages/ui/src/components/ui/` (button, input, field, card, alert, badge, table,
dialog, sheet, dropdown menu, sidebar, empty, skeleton, spinner, checkbox, radio group, avatar, breadcrumb, tooltip,
separator). A new one is added from shadcn's registry as it comes.

## Changes to shadcn's components

Kept to what the product needs, each marked `m-ai-a:` in the code:
- `sidebar.tsx` does not write its `sidebar_state` cookie: the console's only cookie is its session.
- `sidebar.tsx`: the phone drawer is at most 85 % of the screen wide (`min(18rem, 85vw)`), so it can be closed by
  tapping beside it at 130 % text on a 320 px phone.
- `sidebar.tsx`, `sheet.tsx`, `dialog.tsx`, `breadcrumb.tsx`, `spinner.tsx`: their few screen-reader texts ("Close",
  "Loading" …) go through `kitText`, so they are read in the console's language; translations in
  `packages/ui/src/texts/it.json`.

## Texts

Italian first, English too. The English text is the key; translations are in `src/i18n/it/*.json`, one file per group of
pages. A design that changes a text changes it there; a test fails on a missing or unused one.
