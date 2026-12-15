# The new console: notes for its designer

The new console is built from [shadcn/ui](https://ui.shadcn.com) components (style "new-york", Radix primitives,
Tailwind CSS 4, Lucide icons), copied into the repository and owned here. Today's look is shadcn's neutral theme with
the product's blue accent: a starting point, meant to be replaced by your design without rewriting screens.

## Where the look lives

One file holds every value of the look: [`packages/tokens/src/console.ts`](../../packages/tokens/src/console.ts).

| In console.ts | What it sets | Tailwind names the components use |
|---|---|---|
| `consoleLight`, `consoleDark` | every colour, light and dark | `bg-primary`, `text-muted-foreground`, `border-input`, `bg-overlay` … |
| `consoleShape.radius` | the base corner radius | `rounded-xs`, `-sm`, `-md`, `-lg`, `-xl`: 0.4, 0.6, 0.8, 1 and 1.4 times it |
| `consoleShape.radiusPill` | the ends of badges and avatars | `rounded-pill` (round; `0rem` squares them), from `--pill-radius`, which can be set at run time like `--radius` |
| `consoleShape.spacing` | density: one step of space | every padding, gap, height and icon size (`p-4`, `gap-2`, `h-9`, `size-4`) |
| `consoleShape.text` | text sizes and line heights, in rem | `text-xs` … `text-3xl` |
| `consoleShape.shadow` | depth | `shadow-2xs` … `shadow-lg` |
| `consoleShape.focus` | the keyboard focus line and the halo around fields | used by every control |
| `consoleShape.fontSans`, `fontMono` | type | `font-sans`, `font-mono` |
| `consoleShape.trackingCode` | letter spacing of one-time codes | `tracking-code` |
| `consoleShape.targetMin` | the smallest control at any density (24 px at 100 % text, WCAG 2.5.8) | `min-h-(--target-min)` on `xs` buttons |
| `consoleShape.sidebar` | the side menu's widths: open, folded, phone drawer | `--sidebar-width`, `-icon`, `-mobile` |

```
packages/tokens/src/console.ts   (data)
        │  pnpm --filter @m-ai-a/tokens generate
        ▼
packages/tokens/generated/console.css   (CSS variables + the Tailwind theme; never edited by hand)
        ▼
components use the Tailwind names only
```

Tailwind's own text sizes, radii, shadows and fonts are cleared in the generated theme, so a component can use only
what the tokens define. No component or page writes a colour, a pixel size, a radius, a font, a text size or a shadow
of its own; `apps/console/test/catalog.test.ts` fails if one does, in the kit, in every page and in the gallery:
in a class, in an arbitrary property (`[border-radius:…]`), in a rem size in brackets (`h-[2.3rem]` would ignore the
density) or in an inline style (a style object may set only custom properties). It also fails on a radius, shadow,
text size or font name the tokens do not define (`rounded-2xl`, `shadow-xl`, `text-4xl`): those draw nothing.
The check reads what is written in the files, strings inside a `${…}` of a template included; it cannot follow
classes kept in a variable (`className={CLS}`), so keep a page's classes written where they are used.
So a new design is a change of values in that one file, plus layout changes in the screens where the design asks
for them. Then run `pnpm --filter @m-ai-a/tokens generate` and `pnpm --filter @m-ai-a/tokens test`.

### Changing the brand colour, the density, the radius

- **Brand colour:** `DEFAULT_ACCENT` and `DEFAULT_ACCENT_DARK` in `packages/tokens/src/roles.ts`; they become
  `primary` and `ring` (made readable, see below). Any other colour: its entry in `consoleLight` / `consoleDark`.
- **Density:** `consoleShape.spacing`. 0.25rem is shadcn's; about 0.225rem is compact, 0.275rem roomy. Every
  control, gap and padding follows; text sizes do not (they are `consoleShape.text`).
- **Radius:** `consoleShape.radius`. The other radii are in proportion to it, so 0 makes every corner square.
  Badges and avatars keep round ends (`consoleShape.radiusPill`); set it to `0rem` too for a square look. Radio
  buttons and status dots stay round (`rounded-full`): they are circles.
- **Text sizes, shadows, focus:** their entries in `consoleShape`, in rem for sizes.

The gallery (below) lets you try a brand colour, a density and a radius on every component before changing the file.

## The gallery: every component in one place

`/console/gallery`, for owners and admins (not in the menu): every component in every variant, light and dark side by
side, with the colours, text sizes, radii and shadows they are drawn from. Menus and dialogs open in the theme of the
side they belong to. Three controls try an organisation's colour (as it can be saved: `#` and six hex digits), a density and a radius
without saving anything. They apply to the two panels only; the page's own header keeps the live theme.
The page is `src/gallery/Gallery.tsx`; a new component or variant is added there too.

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
| `destructive`, `destructive-foreground` | errors and dangerous actions; the text on a destructive button |
| `border` | dividers |
| `input` | the border of fields and checkboxes |
| `ring` | the focus ring |
| `overlay` | the dimming behind dialogs and the phone menu |
| `sidebar`, `sidebar-*` | the side menu |
| `radius` (`consoleShape`) | the base radius |

## The organisation's brand

Each organisation brings its name, its logo and its colour (Settings, branding; the server sends them as `brand` with
the signed-in person and with the sign-in page). Name and logo are shown as they come. The colour goes through
`brandVars` (`packages/tokens/src/brand.ts`): it replaces `primary`, `ring` and their sidebar twins at run time, on top
of the same tokens, darkened or lightened until it stays readable. Nothing else changes per organisation, so a design
works for every organisation if it works with any primary colour. Per-organisation choices beyond these three are not
built yet; they would be more entries for `brandVars`, never values in a component.

## What the design keeps, whatever it looks like

- **Contrast, WCAG 2.2 AA, tested on every pair:** text 4.5:1 on its background; the border of a field and the focus
  ring 3:1. shadcn's own neutral theme misses this in two places, which is why `muted-foreground` and `input` differ
  from it today. A theme below AA fails the test with the pair and its ratio.
- **Any primary colour stays readable:** the organisation's colour and the product's own `primary` are darkened or
  lightened until they are readable as text, as a button and as a button under the pointer (shadcn draws it at 90 %
  then; `packages/tokens/src/accent.ts`), so a slightly different shade may come out than the one written.
- **Keyboard focus you can see:** buttons, links, checkboxes and the like get a line in the `ring` colour around them
  (`consoleShape.focus`, 2 px today; `packages/ui/src/styles.css`), because shadcn's own ring, the ring colour at
  50 %, is about 2.3:1 on white. Text fields, text areas and selects show focus as shadcn draws it: their border turns
  the `ring` colour (the part that reaches 3:1) and the halo (`focus.halo`, the ring colour at 50 %) grows around it.
  A design may change how focus looks, as long as it stays at 3:1 against what is around it.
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
| The component gallery | `src/gallery/Gallery.tsx` |

Addresses (`src/router.tsx`): the organisation's pages at `/console/<page>` inside its frame (`AppShell`, the
organisation's menu and brand). The platform area, Proxima's view of every organisation, will get its own frame and
menu beside it under `/console/platform/`; the gallery has its own frame at `/console/gallery`.

The components themselves are in `packages/ui/src/components/ui/` (button, input, field, card, alert, badge, table,
dialog, sheet, dropdown menu, sidebar, empty, skeleton, spinner, checkbox, radio group, avatar, breadcrumb, tooltip,
separator, toggle, toggle group). A new one is added from shadcn's registry and then held to the same rules: tokens only, looks as variants.

## Components and variants

The components are owned: their looks are variants (`cva`), and a page gives a component only its place (margins,
width, grid, alignment), never its look; the catalogue test fails on a page that sets a component's colour, padding,
type, border, corner or shadow. A look a page needs becomes a variant here, and the gallery shows it.

Variants added to shadcn's, each marked `m-ai-a:` in the code:
- `Button`: `variant="quiet"` (a secondary link: muted and underlined), `size="inline"` (a link-style button inside
  text, with no box), `wrap` (a long label wraps instead of running out of the button, its icon beside the first
  word; the button keeps the box of its size, as tall with an icon or a spinner as without; the sign-in screens use
  it).
- `Input`: `variant="otp"` (a one-time code: large, monospaced, spaced) and `variant="code"` (a recovery code).
- `Label`: `variant="option"` (beside a checkbox or radio button: regular weight, may wrap).
- `Empty`: `variant="outline"` (the dashed frame).
- `Card`: `size="sm"` (less space inside, for a figure; as shadcn's newer card); `CardTitle variant="figure"` (a
  large figure with digits of equal width) and `variant="figure-fit"` (a long figure, such as two numbers, kept on one
  line: as large as its card's wrapper, `@container/figure`, allows, up to the figure's size).
- `Toggle`, `ToggleGroup` (a choice of a few, such as the period of a page with figures): with `variant="outline"`
  the chosen item is filled with the primary colour and its text is primary-foreground, 3:1 and more against the other
  options, not only against the page, so it differs in lightness and not by hue alone (shadcn's grey fill is about
  1.1:1 against them, a primary border alone about 1.6:1); outlined items overlap by their border so the chosen one
  shows all of it.

Other changes to shadcn's components, each marked `m-ai-a:` in the code:
- Every fixed value moved to the tokens: the focus halo and ring widths, the checkbox and tooltip-arrow radii, the
  text colour of destructive buttons and badges (`destructive-foreground`), the overlay behind dialogs (`overlay`),
  the round ends of badges and avatars (`rounded-pill`), the side menu's widths, pixel nudges (now steps of
  `spacing`), and the dialog's distance from the screen's edge and the menus' least width (steps of `spacing` too).
- `button.tsx`: `outline` sets its text colour, so it stays readable inside a coloured alert; a destructive button in
  dark mode is 60 % at rest and 50 % under the pointer (shadcn's turns it 90 %, below 4.5:1). `xs` and `icon-xs` are
  never smaller than `--target-min`, even at a compact density.
- `alert.tsx`: the title wraps instead of being cut to one line.
- `dialog.tsx`: a dialog is never taller than the screen (less a margin); a taller one (a phone held sideways, large
  text, 400 % zoom) scrolls inside, so its title, its close button and its actions can always be reached. On a screen
  at least 18rem high (the kit's `tall` variant, `packages/ui/src/styles.css`) its footer (the actions) stays in view
  at its foot while the rest scrolls, on the dialog's own background; below that the whole dialog scrolls, because
  the footer (about 120 px with its buttons stacked) would leave almost nothing of a dialog at 400 % zoom on a 720 px
  screen (180 px high). A media query reads rem at the person's text size, as the footer's height follows it: 18rem
  is 288 px at 16 px text and 360 px at 125 %, so a phone held sideways (390 px) keeps the footer at both. While
  more content is below the footer, a hairline on its top shows it goes on underneath (scroll-state queries, where
  the browser has them); the dialog's scroll padding keeps a focused item above the footer (WCAG 2.4.11), and the
  footer keeps clear of the focus ring of the control just above it. `DialogFooter` must be a direct child of
  `DialogContent`: the scroll padding finds it with `has-[>[data-slot=dialog-footer]]`, and its margins assume the
  dialog's `gap-4` and `p-6`. A footer inside a `<form>` would lose the scroll padding and overlap the last field:
  keep it after the form and link its submit button with `form="…"`.
- `table.tsx`: cells wrap (no sideways scrolling at large text) and the outer ones keep off the frame.
- `sidebar.tsx`: a menu button with its menu open keeps the selected colour.
- Menus, dialogs, drawers and tooltips open inside a `PortalContainer` when there is one (`packages/ui/src/lib/portal.ts`),
  so in the gallery they take their side's theme.
- `sidebar.tsx` does not write its `sidebar_state` cookie: the console's only cookie is its session.
- `sidebar.tsx`: its widths are tokens; the phone drawer is at most 85 % of the screen wide
  (`min(var(--sidebar-width-mobile), 85vw)`), so it can be closed by tapping beside it at 130 % text on a 320 px
  phone.
- `sidebar.tsx`, `sheet.tsx`, `dialog.tsx`, `breadcrumb.tsx`, `spinner.tsx`: their few screen-reader texts ("Close",
  "Loading" …) go through `kitText`, so they are read in the console's language; translations in
  `packages/ui/src/texts/it.json`.

## Texts

Italian first, English too. The English text is the key; translations are in `src/i18n/it/*.json`, one file per group of
pages. A design that changes a text changes it there; a test fails on a missing or unused one.
