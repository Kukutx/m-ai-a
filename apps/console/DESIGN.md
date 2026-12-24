# The new console: notes for its designer

The new console is built from [shadcn/ui](https://ui.shadcn.com) components (style "new-york", Radix primitives,
Tailwind CSS 4, Lucide icons), copied into the repository and owned here. Its look is a **theme**: data in
`packages/tokens`, never values in a component. The default theme, `m-ai-a`, is the designer's console of December
2026 with the fixes below; `institutional` is a neutral public-administration look (blue, the platform's fonts, flat
buttons, small corners). An installation picks one; an organisation's colour goes on top of either.

## Where the look lives

| File | What it holds |
|---|---|
| [`packages/tokens/src/themes.ts`](../../packages/tokens/src/themes.ts) | `THEMES`: each theme's colours light and dark, its accent, its gradients (or `null`: flat), its tints, radius, density, control border, fonts, text sizes, label tracking and shadows. `themeColors()` works out the accent-based colours and makes each one that carries text readable; `themeShape()` gives the rest as CSS variables |
| [`packages/tokens/src/console.ts`](../../packages/tokens/src/console.ts) | what every theme shares: the focus line, the smallest target, the side menu's widths, the letter spacing of codes; `consoleLight` / `consoleDark` / `consoleShape` are the default theme's values |
| [`packages/tokens/src/float.ts`](../../packages/tokens/src/float.ts) | what floats over the page (a tooltip, a menu): how much the page shows through, the blur, the edge, the tooltip's wait, and the two colours that change there so that they read over anything |
| [`packages/tokens/src/fonts.ts`](../../packages/tokens/src/fonts.ts), `packages/tokens/fonts/` | the brand's fonts (Poppins, Outfit), Latin subset in WOFF2 with their licence (`OFL.txt`), served with the console; never from Google's servers |
| [`packages/tokens/src/brand.ts`](../../packages/tokens/src/brand.ts) | an organisation's colour in place of the accent, by the active theme's rules |
| [`packages/tokens/src/contrast.ts`](../../packages/tokens/src/contrast.ts) | every pair of colours a component draws, measured in every theme and scheme, with nine organisation colours too |

| Value | Tailwind names the components use |
|---|---|
| colours (`light`, `dark`) | `bg-primary`, `text-heading`, `border-input`, `bg-field`, `bg-track`, `text-success`, `bg-count` … |
| `radius` | `rounded-xs`, `-sm`, `-md`, `-lg`, `-xl`: 0.4, 0.6, 0.8, 1 and 1.4 times it |
| `radiusPill` | `rounded-pill` (badges, avatars, switches; `0rem` squares them) |
| `spacing` | density: every padding, gap, height and icon size (`p-4`, `gap-2`, `h-9`, `size-4`) |
| `controlBorder` | `border-(length:--control-border)` on fields and outlined buttons |
| `fonts.text`, `fonts.heading`, `fonts.mono` | `font-sans` (the page), `font-heading` (titles, figures, the product name), `font-mono` |
| `text` | `text-2xs` … `text-3xl`, in rem, nothing under 0.6875rem (11 px at 100 %) |
| `trackingLabel` | `tracking-label` (small upper-case labels: menu sections, the line above a page title, table headings) |
| `shadow` | `shadow-2xs` … `shadow-lg`; the main button's own is `--button-shadow` |
| `gradient` | `bg-(image:--button-fill)`, `--button-fill-hover`, `--decor-fill`, `--tint-fill` (below) |

```
packages/tokens/src/themes.ts, console.ts   (data)
        │  pnpm --filter @m-ai-a/tokens generate
        ▼
packages/tokens/generated/console.css   (the default theme on :root, every other under
        │                                [data-console-theme="<name>"], light and dark; never edited by hand)
        ▼
components use the Tailwind names only
```

Tailwind's own text sizes, radii, shadows and fonts are cleared in the generated theme, so a component can use only
what the tokens define. No component, page, stylesheet or the page itself (`index.html`) writes a colour (hex,
`rgb()`, a named colour), a pixel size, a radius, a font family, a text size or a shadow of its own;
`apps/console/test/catalog.test.ts` fails if one does, in the kit, every page, the gallery and the stylesheets:
in a class, in an arbitrary property (`[border-radius:…]`), in a rem size in brackets (`h-[2.3rem]` would ignore the
density), in an inline style (a style object may set only custom properties) or as a font family name any theme's
stacks hold. It also fails on a radius, shadow, text size or font name the tokens do not define (`rounded-2xl`,
`shadow-xl`, `text-4xl`): those draw nothing. The exceptions are one list in that test, each with its reason (today:
the white behind a QR code, which a camera reads whatever the theme, and the gallery's swatch of the decoration).
The check reads what is written in the files, strings inside a `${…}` of a template included; it cannot follow
classes kept in a variable (`className={CLS}`), so keep a page's classes written where they are used.
After changing a theme, run `pnpm --filter @m-ai-a/tokens generate` and `pnpm --filter @m-ai-a/tokens test`.

### Themes: which one, and adding one

- **Which one:** `m-ai-a` unless the installation picks another. `setThemeName()` (`packages/ui/src/lib/theme.ts`)
  writes it on `<html>` as `data-console-theme="<name>"` (the default theme removes the attribute) and repaints the
  organisation's colour by that theme's rules; the sign-in pages call it with `brand.theme` when the server sends
  one. The server's side is still to come with the server and protocol change of the new look: an installation
  setting (`console-theme`; absent or unknown: `m-ai-a`), written on `<html>` in the page the server sends and sent
  as `brand.theme` with the sign-in page and the signed-in person. Until then every installation shows `m-ai-a`, and
  the gallery switches themes to try them. The attribute is not `data-theme`: the classic console uses that for
  light and dark.
- **Adding one:** a new entry in `THEMES` with every colour light and dark (the test fails on a missing one), and its
  name in `ThemeName`. No component changes. The contrast test measures it at once, with organisation colours too.
- **Turning things off:** `gradient: null` gives flat buttons and no coloured shadow, and
  every screen still looks finished; `tint: null` keeps the theme's neutral hover surface; `fonts` set to the
  platform's stack (`SYSTEM_FONT`) downloads no font file (a file loads only when a stack names its family).
- **Mascot and logos** are installation settings, never required: with no logo the product's name stands alone and
  the layout closes up (no empty box, no letter in a square).

### Changing the brand colour, the density, the radius

- **Brand colour:** the theme's `accent`; `primary`, `ring`, the gradients and the tints are worked out from it and
  made readable. Any other colour: its entry in the theme's `light` / `dark`.
- **Density:** the theme's `spacing`. 0.25rem is shadcn's; about 0.225rem is compact, 0.275rem roomy. Every
  control, gap and padding follows; text sizes do not (they are the theme's `text`).
- **Radius:** the theme's `radius`. The other radii are in proportion to it, so 0 makes every corner square.
  Badges, avatars and switches keep round ends (`radiusPill`); set it to `0rem` too for a square look. Radio
  buttons and status dots stay round (`rounded-full`): they are circles.
- **Text sizes, shadows:** the theme's `text` and `shadow`, in rem for sizes; focus is `consoleShape.focus`.

The gallery (below) lets you try a theme, a brand colour, a density and a radius on every component before changing
the file.

## The designer's look, the default theme

Her values and where they live in `THEMES["m-ai-a"]`; the ones the contrast test refused were changed, with the
reason. Her later accessible values (sign-in pages, 2026-12-15) replace her first console values where they differ.

| Her value | Where | Kept or changed, and why |
|---|---|---|
| primary `#0B7F86` | `accent`; the main button's middle stop | as text on her page background `#F3F6F6` it is 4.40:1, so `primary` (links, the line above a title, outlined buttons) comes out `#0B7A81` (4.70) |
| button `#0A6A71` → `#0B7F86` at 55 % → `#0E7F62`, 120° | `gradient.button`, `gradient.angle`, `gradient.via` | hers; white on every point of it at 4.78:1 or more (measured along the blend, not only at the stops). In dark her first stop is 2.6:1 on the card, so there it is lifted to `#1C747B` (3:1, same hue) |
| her first gradient `#0B6F7A` → `#0E8F86` → `#22B27F` | `gradient.decor` | white on its end is 2.71:1, so it is decoration only (chart areas, shapes without text): never under text, a test makes sure |
| text `#2B3F42`, titles `#12302F`, secondary `#5D7275` | `foreground`, `heading`, `muted-foreground` | hers |
| pale labels `#8EA3A5` (table headings) | `muted-foreground` | 2.65:1 on white: they use her secondary text colour, with her upper case and letter spacing (`tracking-label`) |
| placeholder `#5F7376`, field `#F7FAFA` | `placeholder`, `field` | hers |
| field border `#7F9395` (first `#DDE8E8`) | `input` | `#809092`: hers is 3.23:1 on white but 2.96 on her page background, and a control's border needs 3:1 |
| error `#B3261E` on `#FDECEA`; warning `#7A4A00` on `#FFF4E0`; success `#13795B` on `#E1F5EC` | `destructive`, `destructive-soft`, `warning`, `warning-soft`, `success`, `success-soft` | hers |
| counter `#C8352A` (first `#EF5A4C`, 3.37:1) | `count` | hers |
| chart line `#F0A43A` | `chart-2` | `#D48210`: hers is 2.08:1 on white as a line; the lighter tone can fill areas |
| page `#F3F6F6`, cards white, borders `#DDE8E8` | `background`, `card`, `border` | hers |
| chosen menu entry: tint of her gradient | `--menu-chosen` on `--menu-ground`, `--menu-hover` | flat in the menu of both consoles, calmer beside a long list: 12 % of the primary colour on a ground with 3 % of it; `activeTint` → `--tint-fill` stays for chosen items elsewhere (classic console); the text of both, `sidebar-primary` (`#06747A`), is held to 4.6:1 |
| chosen segment: white raised item | `toggle.tsx` (outline) | with a primary border: the white item alone is about 1.2:1 against the groove, a choice needs 3:1 (WCAG 1.4.11) |
| avatar circles in the gradient, with initials | `avatar.tsx` (`variant="brand"`) | the button fill, which carries text, not the decoration |
| Poppins (text), Outfit (titles, figures) | `fonts`, `packages/tokens/fonts/` | hers, served from the console |
| sizes in px (labels at 10–10.5 px) | `text` | in rem, so they follow the person's text size; nothing under 11 px |
| radii 10–14, field and outlined button border 1.5 px | `radius` (0.625rem), `controlBorder` | hers |
| soft shadows tinted with her darkest teal | `shadow` | hers |
| light only | `dark` | a dark scheme from her hues, measured as the light one |
| no phone layout | the existing phone shell | the menu as a sheet from a bar at the top, in her colours |

An organisation's colour follows her rule for customers: its button runs from a darker shade into the colour itself
(her second colour is optional and is the primary when not given), and the decoration takes her lightness and
chroma but not her turn of hue, so a red stays red (taking the teal's turn towards green, it ended in magenta).

### The decoration and the fills

The theme's gradients are drawn through four variables: `--button-fill` and `--button-fill-hover` (main buttons,
the brand avatar, a switch that is on), `--tint-fill` (a chosen item) and `--decor-fill` (decoration only).
They are declared with each scheme's colours, not on `:root`: a variable that reads others is worked out where it is
declared, so an organisation's colour or a dark panel inside a light page gets its own. The decoration goes only on
an element with `aria-hidden="true"` and nothing inside (the catalogue test checks it).

## The gallery: every component in one place

`/console/gallery`, for owners and admins (not in the menu): every component in every variant, light and dark side by
side, with the colours, fills, text sizes, radii and shadows they are drawn from. Menus and dialogs open in the theme
of the side they belong to. Four controls try a theme (on the whole page, given back when you leave), an
organisation's colour (as it can be saved: `#` and six hex digits), a density and a radius without saving anything.
The page is `src/gallery/Gallery.tsx`; a new component or variant is added there too.

## From a Figma or shadcn theme to the tokens

shadcn themes (the shadcn Figma kits, the theme builders on ui.shadcn.com or tweakcn) use the same variable names the
tokens use. Copy each value across into a theme's `light` and `dark` in `themes.ts`, as hex (`#1d4ed8`); the
product's own names (`heading`, `field`, `track`, `divider`, the status colours, `count`, `placeholder`) are filled
in the same way:

| Figma / shadcn variable | What it colours here |
|---|---|
| `background`, `foreground` | the page and its text |
| `card`, `card-foreground` | panels, the sign-in card, table frames |
| `popover`, `popover-foreground` | menus |
| `primary` | goes into the theme's `accent`: `primary`, the buttons' fill, links and the active state are worked out from it; **the organisation's own colour replaces it** |
| `secondary`, `secondary-foreground` | secondary buttons, step numbers |
| `muted`, `muted-foreground` | quiet surfaces; hints and secondary text |
| `accent`, `accent-foreground` | hover and selected rows of menus (a quiet surface, not the brand colour) |
| `destructive`, `destructive-foreground` | errors and dangerous actions; the text on a destructive button |
| `border` | dividers |
| `input` | the border of fields and checkboxes |
| `ring` | the focus ring |
| `overlay` | the dimming behind dialogs and the phone menu |
| `sidebar`, `sidebar-*` | the side menu |
| `radius` (the theme's) | the base radius |

## The organisation's brand

Each organisation brings its name, its logo and its colour (Settings, branding; the server sends them as `brand` with
the signed-in person and with the sign-in page). Name and logo are shown as they come; with no logo, the name alone.
The colour goes through `brandVars` (`packages/tokens/src/brand.ts`): it takes the place of the theme's accent at run
time, so `primary`, `ring`, the gradients, the tints and their sidebar twins follow it by the active theme's rules,
darkened or lightened until each stays readable. Nothing else changes per organisation, so a design works for every
organisation if it works with any accent; the contrast test runs every pair with nine organisation colours.

## What the design keeps, whatever it looks like

- **Contrast, WCAG 2.2 AA, tested on every pair:** text 4.5:1 on its background; the border of a field and the focus
  ring 3:1. shadcn's own neutral theme misses this in two places, which is why `muted-foreground` and `input` differ
  from it today. A theme below AA fails the test with the pair and its ratio.
- **Any primary colour stays readable:** the organisation's colour and the theme's accent are darkened or lightened
  until they are readable as text, as a button and under the pointer (`primary-hover`, `button-hover-*`;
  `packages/tokens/src/accent.ts`, `themes.ts`), so a slightly different shade may come out than the one written.
  Text on a gradient is held to 4.6:1 at its stops and measured at its worst point along the blend. Each stop of the
  main button also stands 3:1 apart from the card and the page (a switch that is on, a button's shape): a dark
  organisation colour on a dark page is lifted as far as its white text allows.
- **Keyboard focus you can see:** buttons, links, checkboxes and the like get a line in the `ring` colour around them
  (`consoleShape.focus`, 2 px today; `packages/ui/src/styles.css`), because shadcn's own ring, the ring colour at
  50 %, is about 2.3:1 on white. Text fields, text areas and selects show focus as shadcn draws it: their border turns
  the `ring` colour (the part that reaches 3:1) and the halo (`focus.halo`, the ring colour at 50 %) grows around it.
  A Windows contrast theme drops shadows and repaints borders, so there every control, fields included, gets the line,
  in the theme's own `Highlight` (`e2e/console-next-contrast.spec.js`).
  A design may change how focus looks, as long as it stays at 3:1 against what is around it.
- **A Windows contrast theme** drops fills and the brand's colours too. What a fill says is said there with the theme's
  own colours and a shape: what is on, pressed, chosen or open is filled with `Highlight`, a switch shows its knob, a
  button that is not plain text has a border, as have a menu, a tooltip and the box of a chart's day, a bar is a frame
  filled as far as its share goes, a share's ring a thin circle that is thick that far, and a chart's second line is
  dashed, with its mark in the legend, while the grid is faint and solid (`packages/ui/src/styles.css`, same test). A
  new control whose state is only a fill or a colour needs the same. The browser leaves the colours of an SVG drawing
  alone: they are the console's own light or dark, which may be the opposite of the contrast theme's, so a drawing that
  says something takes the theme's (`CanvasText`, `Canvas`), and every icon the colour of the words beside it, whatever colour
  a component or a page gives it. A state is in a word or a shape as well as in a colour.
- **A trend's marks** (`SeriesMark` in `chart.tsx`, the same in the legend and in a day's box) say which series of the chart
  a name or a figure is, by its shape as well as its colour, printed too: a filled block for the area, a line as thick as
  the chart's for the line. A figure the chart does not draw has none, only the room of one: all start on one line. A
  mark stands with the first line of its name, and the legend has the card's whole width under the title
  (`e2e/console-next-trend.spec.js`).
- **What floats over the page** (a tooltip, a menu, the box of a chart's day) is light: the panel's colour with the page
  showing through a little, blurred and evened out, a thin edge and the theme's large shadow, the same in the classic
  console (`float-surface` in `packages/ui/src/styles.css`, values in `packages/tokens/src/float.ts`). Its text keeps 4.5:1 over any colour behind
  it, by the tokens' test and on the screen (`e2e/console-next-float.spec.js`). It is solid where the browser cannot
  blur and where the person asks for less transparency, more contrast or a contrast theme.
- **A finger's 44 px** (`targetTouch` in the tokens; `pointer: coarse` only, nothing changes with a mouse; the same at
  every text size, a finger does not grow with it, and never less than the control itself; on the sign-in pages it grows
  as on the classic ones): a button with
  words, a field, a menu's entry, a tab and a row of choice are that tall (the sign-in's «Later» only answers over that
  much: it is drawn as tall as the classic console's); an icon, and the button inside a field («Show»), keep their look and
  answer over 44 × 44 px round their middle (`touch-icon`), so their neighbours leave them that room, and so does what folds
  a part away and stands alone («Advanced settings», «Technical details», «Other ways to sign in») and a line of text that
  is a control of its own («Show all», a line of «Needs attention»: the button's size `line`; `inline` is for a link in a
  sentence); a tick box, a radio or a switch answers over
  its whole row (`touch-option` on the row that holds it and its label). `e2e/console-next-touch.spec.js` counts the
  pixels of each control and sees that no two areas meet.
- **Light, dark and the system's choice,** chosen by each person.
- **The person's text size:** every size is in `rem`; screens are checked at 130 % text on a phone (390 × 844) and on a
  laptop (1366 × 768), and on tablets, a foldable and a phone at 125 % (`e2e/console-next-devices.spec.js`). What
  switches with the room (cards or a table, a title beside its actions or above them) reads the page's own width
  (a container query, or a wrapping row), not the screen's, so the side menu and the text size count. A word longer
  than its line goes on under it everywhere (the body's `overflow-wrap`); a shorter one is never cut, by a hyphen
  either (no `hyphens-auto`; «e-mail» stays in one piece, `src/i18n/index.ts`); where such a word sets the width of a column (a
  table, a row, a grid's track), words people typed also say `wrap-anywhere`, which narrows it, and a grid names its
  columns (`grid-cols-1`), so one long word never widens a card, a table or the page. A text that may hold a file's
  name, an address or another name without spaces goes through `LongText` (`src/shell/LongText.tsx`): it goes
  whole to the next line where it fits there; a longer one breaks first after a `/ . _ -`, an e-mail address before its
  `@` (its domain stays in one piece at a computer, as in the classic console; on a phone a long one breaks after a sign
  too). Beside a row's actions (`AroundEnd`) it starts by them. What is copied and what a screen reader has is the text
  as it is. A link that opens a new tab has its sign after its last word (`PageLink`, and `SiteLink` for a page of the
  customer's website, `src/links.tsx`).
- **Fonts ship with the console** or are the system's: nothing is loaded from another site (the page rule forbids it).
- **No emoji in the interface.** Gradients, the mascot and logos belong to a theme or an installation, never to a
  component: each can be off, and every screen still looks finished.

## Screens and where they live

| Screen | File |
|---|---|
| Sign-in, joined to the session (e-mail and password, single sign-on, admin key, forgot password) | `src/signin/SignIn.tsx` |
| Every sign-in step, drawn from what it is given, in the same design as the classic console's sign-in (`e2e/console-next-signin-parity.spec.js` holds the two together: the same words and parts at the same place, size and colour, light and dark): sign-in with the other ways folded, two-step verification, the same when the sign-in is over (only the way back is left), set up two-step, forgot password and its e-mail, a set-password link (invitation, new password), a link no longer valid, a recovery code used | `src/signin/screens.tsx` |
| Their shared pieces: e-mail and password fields ("Show"), the account after a right password, the new password's rules, the other ways | `src/signin/parts.tsx` |
| Frame of every sign-in step (the installation's texts, logo, picture and mascot; card; language and theme; help) | `src/signin/AuthLayout.tsx` |
| Two-step verification: code, recovery code | `src/signin/screens.tsx` (`SecondFactorStep`), `src/signin/CodeField.tsx` |
| Set up the authenticator app (QR code, key, code) | `src/signin/TotpEnrolment.tsx` |
| An operator without an authenticator app: the password again, the set-up, the recovery codes, then the customers | `src/platform/SecondFactorSetup.tsx` |
| Recovery codes, shown once | `src/signin/RecoveryCodes.tsx` |
| The frame of the console: side menu by category with the organisation's mark, a bar on phones that opens it as a sheet, account menu | `src/shell/AppShell.tsx`, menu entries in `src/shell/nav.ts` |
| A newer version of the console, said where nothing moves for it: a row at the foot of the open menu, or an icon beside "Help" with no room for the row; in the folded menu a badge on the account's picture and the first entry of its menu; on a phone an icon in the bar; on the sign-in a line | `src/shell/UpdateNotice.tsx`, the badge in `src/shell/AccountCard.tsx`, the sign-in's in `src/shell/UpdateLine.tsx` |
| Page title, the line above it (its group in the menu), description | `src/shell/PageHeading.tsx` |
| Widgets (read-only list; cards on phones, a table on computers) | `src/pages/widgets/WidgetsPage.tsx` |
| A page not moved yet ("still in the classic console"), page not found | `src/pages/ClassicPage.tsx` |
| A page while its code downloads, or one that could not be downloaded (under its title, with Reload) | `src/pages/PageLoader.tsx` |
| The component gallery | `src/gallery/Gallery.tsx` |
| Every sign-in step in each state, the installation's page tried from the address (`?screen=`, texts, images, theme, colour) | `src/gallery/SignInGallery.tsx` |

Addresses (`src/router.tsx`): the organisation's pages at `/console/<page>` inside its frame (`AppShell`, the
organisation's menu and brand). The platform area, the provider's view of every organisation, has its own frame and
menu beside it under `/console/platform/` (`src/platform/PlatformLayout.tsx`); it is the whole console for an operator:
every other address leads there, to the page for the same matter where there is one. The gallery has its own frame at `/console/gallery`, and the sign-in steps
at `/console/gallery/sign-in`.

The components themselves are in `packages/ui/src/components/ui/` (button, input, field, card, alert, badge, table,
dialog, sheet, dropdown menu, row actions, sidebar, empty, skeleton, spinner, checkbox, radio group, switch, avatar, breadcrumb,
tooltip, separator, toggle, toggle group). A new one is added from shadcn's registry and then held to the same rules: tokens only, looks as variants.

## Components and variants

The components are owned: their looks are variants (`cva`), and a page gives a component only its place (margins,
width, grid, alignment), never its look; the catalogue test fails on a page that sets a component's colour, padding,
type, border, corner or shadow. A look a page needs becomes a variant here, and the gallery shows it.

**A row's actions** (`row-actions.tsx`) are icons at every size of screen, in every list: `RowActions` holds them,
`RowAction` is one (its name is the tooltip and the accessible name), `RowMenu` the «⋯» with every action of the row,
each with its icon and its word. A page says which action its button is (`action="edit"`), and its icon comes from the
one table of both consoles, `action-icons.ts`: one action one icon, one icon one action. A new action is a line there.
One or two that people use most stay outside, and a delete is last and apart in the menu. Where nothing hovers to name
an icon (a touch screen of any size, or one as narrow as a phone) only the first action whose icon is clear alone (edit,
sync, upload, delete, see) stays outside the menu, which names them all. This holds for a row with one action too: every
row with an icon that is not clear alone gives a `RowMenu`, `touchOnly` when it needs none where a pointer hovers. A
laptop with a touch screen has a mouse first and keeps the icons, so a finger on it reads no names. An action that
cannot be used now says why (`off`): it keeps its place and the focus, and the reason is under its name in the tooltip
and in the menu, and describes the button to a screen reader. What is done leaves the menu: the row says it in words
with a tick, all in one quiet look, which take the focus when the «⋯» goes too. The eye that opens what was saved
stays at the end of its words, and two things done are two lines from one edge. In a table's cell the icons stand side by
side. In a conversation the actions of a message stand at the end of its first line, as a row's: who wrote it and what
became of it wrap beside them. A page's main action, a dialog's buttons and an action that acts at once on
something important keep their words.

**A button that is only an icon**, outside a row, is an `IconButton` (`icon-button.tsx`): its `name` is its tooltip and
its accessible name, as a row's; the browser's own tooltip (`title`) is not used for it. Three are not: the menu's button
in the bar at the top and the X of a dialog or a sheet have only the accessible name, and the «?» beside a field
(`FieldHelp`) keeps the browser's tooltip. In a dialog a tooltip would take the first Escape for itself and the window
would need a second.

**A row with more than a name** (`apps/console/src/shell/ListRow.tsx`; a table's row on a phone when it has a menu): what
else is said stands close under the name, however tall the actions beside them (`AroundEnd.tsx`). Its lines are shorter
beside the actions and as wide as the row below them; a line that would wrap more for them, or show less, says
`w-max max-w-full` and goes under them. From 24rem of the row's own width the actions stand beside all of it; under 8rem
(320 px with the text at 200 %) they go under the text. Insights' three
lists of questions share one row: the question across, then a line with the date, the count and the actions at its end; in
a wide list the actions stand beside the question.

**What is the same is drawn by one piece.** A page or a part that could not be read is `LoadError`, a refused action
`ErrorNotice` (`apps/console/src/shell/ErrorNotice.tsx`): the sentence for that error, the server's words folded, and
Try again. The period of a page with figures is `PeriodRow`: its buttons, or a list of choices where they have no room
side by side. While another period (or site) is read, the figures shown stay where they are, dimmed (`UPDATING`), and a
ring turns in the row of the period, in room that is there already: after its buttons, or in the place of a list's
arrow (`NativeSelect`, `busy`); a screen reader is told in words. A ring that draws a share is there only with a share:
beside «—» or «3 of 4» it would read as 0 %. In a list with bars every bar starts and ends at the same place, so their
lengths compare: the figure beside one has its own column, or the bar one length (`BudgetShare`). A part above others
comes with them, not after them: what would push the page down, or change what is above, is waited for, a second at
most and never when it fails (`useHeld`), or keeps its place: a list of facts shows its names while the values are read
(`FactListLoading`), and a filter whose names could not be read stays where it was and says so.

**A row of tabs is one row** (`tabs.tsx`), wherever it stands. One longer than its place scrolls sideways, and only it:
the chosen tab is in sight from the start, whenever another is chosen and on the way Back (the router, which puts back
what was scrolled on a page, never finds this row again), and each end that hides more has a shade over the tab it
cuts, whose words are gone before they reach the arrow that shows the next ones. The arrows are for the pointer and the
finger; the keyboard (one stop, arrow keys, Home and End) and screen readers have the tabs themselves.

**No card is half empty beside a longer one.** Two cards side by side end on one line only when they are about as tall as
each other; else each ends with its own content, and what follows them on the page comes up under the shorter one
(Overview's chart and «Needs attention», `useTaller`; Insights' two columns, `CardColumns`). A chart is not stretched to
fill a hole.

**One left edge, one width.** The words of a notice, of a list of facts, of a table's first column and of a small card
start at the same distance from their frame (`px-4`, `sm:px-4.5`), and a table is as wide as the other parts of its
page at every width (`DataTable`); only one in a narrow card can be as wide as its content (`snug`). A column goes
under the rows only when a name wrapped down to 10rem leaves it no room; names that are titles, or have lines under
them, keep 14rem (`titles`). The values that stand under a table's row start where a column of the table does, when one
is near. A button that starts a line has an edge or a ground: a `ghost` one looks further in than the words above it. A
window that asks nothing keeps no room for fields.

**A window says which button leaves things as they are.** «Cancel» does, but where the step itself cancels something (a
deletion, a recovery) it would say either: there it is «Close». Two buttons side by side are as tall as each other and
their words stand on one line, with an edge or without, with `wrap` or without.

**An explanation has room for its words.** The «?» of a field opens it under the field, over the field's whole width;
the «?» of a figure in a tile opens it over the page (`popover.tsx`, `modal={false}`), so the tile, its row and what
follows stay where they are and can still be read and scrolled. Those words stay in the page's column (`within`) and
stand on an opaque ground, since what they cover is words too; what is said of a table's row (an update that failed)
goes on a line of its own under the row, as wide as the row.

**A date and its time** (`packages/ui/src/lib/moment.ts`) never part at the end of a line: a page writes them with
`dateWithTime`, or `unparted` for words of its own («ieri, 23:05»). The catalogue test fails on a page that does not.
Where the place can be narrower than the two together (a figure, a narrow row, a phone with the text at 200 %) the words
go in a `MomentText` (`apps/console/src/shell/MomentText.tsx`), which parts them before the time and never inside the
figures; elsewhere the element says `wrap-anywhere` or, in a row that wraps, `wrap-break-word`.

Variants added to shadcn's, each marked `m-ai-a:` in the code:
- `Button`: `variant="action"`, `"action-danger"` and `size="action"` are a row's icon (`RowAction`, not used alone):
  quiet, on the primary's tone at 12 % under the pointer, 36 px, and 44 px with an edge on a touch screen.
- `Button`: the default is the theme's fill (its gradient, or flat) with its shadow, text in `button-foreground`;
  `outline` is the secondary button, outlined in the primary on the card. `variant="quiet"` (a secondary link:
  muted and underlined), `size="inline"` (a link-style button inside
  text, with no box), `wrap` (a long label wraps instead of running out of the button, its icon beside the first
  word; the button keeps the box of its size, as tall with an icon or a spinner as without; the sign-in screens use
  it).
- `Button`: `size="xl"` (the sign-in pages' main actions), `variant="flat"` (the primary without a gradient or a
  shadow: the main button of the sign-in pages, as on the classic console's) and `variant="field"` (drawn like a
  field: the language menu at the foot of the sign-in panel).
- `Input`: `variant="otp"` (a one-time code: large, monospaced, spaced) and `variant="code"` (a recovery code);
  `inputSize="lg"` (the sign-in pages' fields, 50 px tall, a 64 px code). `InputGroup` puts an icon before a field
  and an action in it (`InputGroupButton`, such as "Show").
- `Label`: `variant="option"` (beside a checkbox or radio button: regular weight, may wrap) and `variant="strong"`
  (a field's name on the sign-in pages: semibold, in the heading colour).
- `RadioGroup`: `inline` puts a few options of one short word each side by side, on a row that wraps.
- `Alert`: `variant="warning"` (a session that ended: her warning colour with a line at the start) and
  `variant="info"` (the tint, text in the primary).
- `Badge`: `variant="eyebrow"` (the line above the sign-in page's title: the primary, upper case, label tracking).
- `Empty`: `variant="outline"` (the dashed frame).
- `Card`: `size="sm"` (less space inside, for a figure; as shadcn's newer card); `CardTitle variant="figure"` (a
  large figure with digits of equal width) and `variant="figure-fit"` (a long figure, such as two numbers, kept on one
  line: as large as its card's wrapper, `@container/figure`, allows, up to the figure's size).
- `Toggle`, `ToggleGroup` (a choice of a few, such as the period of a page with figures): with `variant="outline"`
  the group is a segmented choice, a groove (`track`) with rounded items; the chosen one is a raised card with its
  text in the primary and a primary border, which stands at 3:1 and more against the groove (WCAG 1.4.11), so the
  choice rests neither on the white fill (about 1.2:1) nor on the hue alone.
- `Spinner`: `quiet` (beside what is read again: the quiet colour, still under `prefers-reduced-motion`); `NativeSelect`:
  `busy` (such a ring in the place of its arrow); `PopoverContent`: `solid` (an opaque ground, for sentences) and `within`
  (the page's column it stays in).
- `Badge`: status labels `success`, `warning`, `attention`, `neutral` (text on its soft surface), with `BadgeDot`
  before the text; `count`, a counter (a solid dot with its number).
- `Switch`: 34 × 20 with a 16 knob; on, the main buttons' fill; off, the controls' border colour (3:1).
- `AvatarFallback`: `variant="brand"` (the signed-in person: the button fill) and `variant="soft"` (others: the tint).
- `Alert`: `destructive` is her error message, the error colour on `destructive-soft`, without a frame.
- `CardTitle`, dialog, sheet and empty titles: the heading font and colour; `figure` in bold.
- `Table`: headings as small upper-case labels; rows parted by the quiet `divider`.
- `Sidebar`: the classic console's menu, so both consoles have one: its rows, gaps, text sizes (`--sidebar-text`), closer
  rows in a short window (`short-menu:`) and account card (`variant="card"`); its ground, the entry under the pointer and the chosen one
  (`--menu-ground`, `--menu-hover`, `--menu-chosen`), its text and icon in `sidebar-primary`; icons in `icon`, drawn once for
  both (`packages/tokens/src/icons.ts`); the counter as `count`. A change to one menu goes into the other
  (`apps/server/static/admin/look.css`); `e2e/console-next-menu.spec.js` compares them.
- `Input`: the field surface, the theme's control border, the `placeholder` colour.

Other changes to shadcn's components, each marked `m-ai-a:` in the code:
- Every fixed value moved to the tokens: the focus halo and ring widths, the checkbox radius, the
  text colour of destructive buttons and badges (`destructive-foreground`), the overlay behind dialogs (`overlay`),
  the round ends of badges and avatars (`rounded-pill`), the side menu's widths, pixel nudges (now steps of
  `spacing`), and the dialog's distance from the screen's edge and the menus' least width (steps of `spacing` too).
- `button.tsx`: `outline` sets its text colour, so it stays readable inside a coloured alert; a destructive button is
  solid in both schemes, `destructive-hover` under the pointer (shadcn's turns it 90 %, below 4.5:1, and 60 % in
  dark). `xs` and `icon-xs` are never smaller than `--target-min`, even at a compact density.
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
- A footer with one button, the «Close» of a window opened to read, stays in view only on a screen with room for the
  header too (`roomy`, 30rem); on a lower one it stands at the end of what is read, and the × at the top closes too.
- In every window the × is on the title's first line and its icon ends where the content does. `DialogContent` finds its
  `DialogHeader` among its children, in a fragment too; a window without one has the × in the same place. Only the title
  keeps clear of it: the words under the title are as wide as the window's content.
- A window opens at its start, its name in sight (`lib/open-focus.ts`): on a low screen the focus that its first field
  would take goes to the title when the field is further down. Only a window opened to type (`autoFocus`) opens on the
  field.
- On a phone every window with a form or a list takes the whole screen (`DialogContent size="reader"`); only a
  confirmation and a one-field form (an upload) stay cards in the middle.
- `table.tsx`: cells wrap (no sideways scrolling at large text) and the outer ones keep off the frame.
- `sidebar.tsx`: a menu button with its menu open keeps the selected colour.
- `popover.tsx`: ours: a few words or a choice of one or two, over the page (a newer version, the support access's
  sentence). On a phone it is solid and as wide as the screen between its margins.
- `tooltip.tsx`: on the light floating surface, without an arrow (a blurred one shows its seam). One provider for the
  page: the first tooltip waits 400 ms under the pointer, the neighbour's and the keyboard's come at once. It stays
  while the pointer is on its button or on it, and goes at once anywhere else, with Escape and with a press, so the only
  name shown is that of the button under the pointer. Where it covers something that can be pressed (a button of the row
  above), that comes first: the tooltip goes, and that one's name and press count
  (`e2e/console-next-float.spec.js`, `console-next-rows.spec.js`). A pressed button's name stays away until the pointer
  has left it. The keyboard's stays through the scroll that shows its button, whatever comes under a pointer at rest. It
  does not come up on a focus the page gives back: what a pointer, Escape, Enter or the space bar closed.
- `dropdown-menu.tsx`: on the same surface; its list scrolls inside it, with a shade at the edge that hides more.
- `badge.tsx`: the default badge turns `primary-hover` under the pointer; a destructive one is solid in both schemes.
- Menus, dialogs, drawers and tooltips open inside a `PortalContainer` when there is one (`packages/ui/src/lib/portal.ts`),
  so in the gallery they take their side's theme.
- `sidebar.tsx` does not write its `sidebar_state` cookie: the console's only cookie is its session. Whether the menu is
  folded, and how wide it is, stay in the browser's storage (`packages/ui/src/lib/menu-width.ts`), one choice for both
  consoles.
- `sidebar.tsx`: the menu's edge (`SidebarEdge`, in place of `SidebarRail`) is pulled, or moved with the arrow keys, from
  13.125 to 20rem; well under the smallest it folds to a rail of icons, as `SidebarFold`, the button beside Help, does
  without any pulling. On the rail the rows keep their height and their name (for screen readers, and in a tooltip beside
  the icon), a group's name is a line, a counter stands at its icon's corner. From one form to the other Help and the
  account's card go straight to their new places (`packages/ui/src/lib/menu-foot.ts`); beside a page that has moved the
  menu keeps its foot where it is in the window and its top goes (`moving-menu.ts`); and the second press of a double
  click goes nowhere (`only-once.ts`). As the classic console's (`lib/side.js`, `lib/menu.js`).
- `sidebar.tsx`: its widths are tokens; the phone drawer is at most 85 % of the screen wide
  (`min(var(--sidebar-width-mobile), 85vw)`), so it can be closed by tapping beside it at 130 % text on a 320 px
  phone.
- `sidebar.tsx`: the menu is one piece, the header, the pages and the footer one after the other. Nothing in it is held
  over the rest (shadcn scrolls the pages between the other two); only a menu taller than the window scrolls by itself,
  whole, with a shade at its bottom while there is more. A long name goes on to a second line.
- `sidebar.tsx`, `use-mobile.ts`: the menu stays beside the page from the tokens' `sidebar.breakpoint` (64rem: 1024 px,
  1280 px at 125 % text), a drawer below it. The stylesheet reads it as the `side-menu:` variant (shadcn's `md:`) and
  the script with the same media query in rem, so the two never disagree; the page beside the menu has `min-w-0`.
- `sidebar.tsx`, `sheet.tsx`, `dialog.tsx`, `breadcrumb.tsx`, `spinner.tsx`: their few screen-reader texts ("Close",
  "Loading" …) go through `kitText`, so they are read in the console's language; translations in
  `packages/ui/src/texts/it.json`.

## Texts

Italian first, English too. The English text is the key; translations are in `src/i18n/it/*.json`, one file per group of
pages. A design that changes a text changes it there; a test fails on a missing or unused one. How a text is
written, its words and where its details go: `docs/console-texts.md`, for both consoles.
