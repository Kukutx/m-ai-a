# Console forms: one pattern

How every dialog and form of the classic console (`apps/server/static/admin`) is laid out. The words in them follow
[console-texts.md](console-texts.md); this page is about where things go. The helpers are in `lib/form.js`, their
styles in `form.css`; `e2e/console-forms.spec.js` holds each dialog and form that uses them to the rules below, with
the check in `e2e/form-audit.js`, which other specs call on the forms they open.

Nothing here is new: each rule is how mature settings pages already do it, named next to the rule. Where Bootstrap
Italia (the Italian public administration's design system) has the same pattern, it is named too: the console's tone
stays formal and plain.

## Rules

1. **Basics first; the rest under «Advanced settings», closed.** A form shows what most people fill in to get it
   working; settings with a good default, rare options and legal or technical details are folded under one
   «Advanced settings» line with a chevron. It opens by itself when a field in it is wrong. A form has one such
   section: when a part of it has its own (an API source's fields), the form's other folded settings go in that one.
   *Vercel's new-project form (build settings folded), Stripe's product form (more options folded); Bootstrap Italia's
   collapse.*
2. **Fill in what the product knows.** A recommended choice is chosen, a name follows what was picked, a known price
   is entered with its currency, and they keep following until the person changes them. A form never stores a value the
   person did not see: a filled-in value shows in its field. A form may fill in; it never changes a stored default.
   *Stripe's prefilled forms, Vercel's framework presets.*
3. **One hint under a control, details behind «?» right after the label.** At most one short line under a control;
   «?» sits right after the label's text (after a tick box's text, after a note's text) and opens the rest below.
   When the text wraps, «?» follows its last word on the last line; it never stands alone on a line or at the far edge
   of a field. *Stripe's help icon beside the label; Bootstrap Italia's form text under the control.*
4. **Two fields side by side line up and leave no empty cell.** Their labels, controls and hints share rows, so the
   controls start at the same height even when one label wraps; a hidden field takes no cell, its neighbour spans the
   row. On a narrow screen they stack; on a wide one, where a page's card lays its fields out in columns, a row takes
   two of those columns and a `narrow()` field one, at the width of the fields around them. *Stripe's and Linear's
   two-column settings rows; Bootstrap's grid rows.*
5. **A hint never repeats its placeholder.** The placeholder shows a value's shape (`support`, `https://…/v1`) or the
   default an empty field takes; it never repeats the label and never holds an instruction («One phrase per line»),
   which goes when typing starts: that is the hint under the field. When the placeholder says it, there is no hint.
   In a dialog, a field that may be left empty says so in its label, «(optional)» (or its group's name does), never
   in its placeholder or at the start of its hint. A settings form whose fields all fall back to a default when empty
   (shown in their placeholders, or said once above them) marks none and carries `data-all-optional`. A list shows
   short names, and what the chosen one means goes in the hint under it. *Each thing said once: console-texts.md
   rule 1; Stripe's fields, where the placeholder is an example and the help says something else; GOV.UK's optional
   fields, hint text and selects; NN/g on placeholders; GitHub's and Stripe's settings, which mark no field optional.*
6. **A line that must be seen is a note, not a value.** Something with consequences (data processed outside the EU) is
   said in the warning colour where the person decides, not only as the value of a list further down.
   *Stripe's and Vercel's inline callouts.*
7. **A control that cannot be used says why, next to it.** A disabled choice carries its reason beside it (a tick
   box under its text, an option of a list in its own line), not in a paragraph elsewhere; «?» may say more.
   *GitHub's disabled options with their reason.*
8. **A unit belongs to its control.** A currency or a unit sits at the control's end, in its frame, and is read with
   it. *Stripe's amount fields; Bootstrap's input group.*

9. **A save says what it did, and Save stays in reach.** Before a change the button says «No changes» (a click saves
   nothing and says so), after one «Unsaved changes» beside it; a refused save keeps every value and shows the reason;
   a save that worked shows «Saved.» at the bottom of the screen and «Saved at 15:32» beside the button, never only
   to screen readers. A long page form keeps its bar at the bottom of the window while it has changes to save, and at
   its own end while it has none (`saveBar`); a dialog keeps its actions at the bottom of the dialog (`formActions`, sticky). Leaving a changed form asks in the page, with «Leave
   without saving», «Keep editing» and «Save» focused; «Save» only where the form's button saves (a reply or an
   invitation being written gets the first two, as «Save» would send it). On a phone a table is `table.stacked` (a
   `data-label` on each cell after the first): each row shows its name, its state and one value, and a tap on it opens
   the other values and the row's actions under it. `lib/foldRows.js` does it for every list, with nothing to mark in
   the view; a new column whose value is worth a glance goes into its `columnKinds()`. What the closed row says is not
   repeated in what it opens; a line under the name that is not a second name or a description gets a `data-label`, and
   what the name's own line says after it («· Settings · every site») a `span` of its own. A row carries its entry's id
   (`data-id`): by it, and not by its name, it stays open when the list is drawn again. Buttons are at least 44 px. *GOV.UK's notification banners and «Check your answers»; Google
   Docs' «All changes saved»; Material's snackbars and bottom app bars; GitHub's mobile lists.*

## Helpers (`lib/form.js`)

| Helper | What it makes |
| --- | --- |
| `field(label, input, hint?, more?)` | A labelled control: label and «?» on one line, the control (or a box holding it), one hint line, the text «?» opens. Same arguments as `ui.js` `field()`. The control is named by the label alone, reads the hint as its description and keeps the label for error messages (`data-label`). |
| `setHint(field, hint)` | Sets, changes or removes the hint of a `field()` (a text or an element; `null` removes it), keeping the control's description in step. |
| `row(...fields)` | Fields side by side, at most two (rule 4). |
| `lead(short, long)` | A short field before a long one in a row (a method before its URL, as API tools show them): the first as wide as it needs. |
| `narrow(field)` | A field for a short value (a time zone, a number of months): one column of a row of two, the whole width where rows stack (GOV.UK's fixed-width inputs, on the form's grid). |
| `check(input, text, hint?, more?)` | A tick box, its text, «?» right after the text, its hint under it. |
| `advanced(...children)` | «Advanced settings», closed (rule 1). |
| `unit(input, text)` | A control with its unit at its end; `.setUnit(next)` changes it, `null` hides it (rule 8). |
| `note(text, more?)` | A line in the warning colour, with an optional «?» (rule 6). |
| `follow(input, auto?)` | A value the form fills in: `.set(value)` changes it while the person has not typed in the field; clearing the field gives it back to the form (rule 2). |
| `saveBar(form, button, { msg, sticky, label, create, extra, savedAt })` | A page form's actions: its message line, the save state («No changes», «Unsaved changes», «Saved at …») and the button, in a bar that stays at the bottom of the window while the form has changes (rule 9). A refusal takes a third of the window at most, then it scrolls. On a phone the bar is one row, the state and the button; `extra` (a restore, a remove) stands above it, at the form's end. `saved()` after a save that worked. |

Outside `lib/form.js`: `toast(text, { tone, action })` and `clock()` in `lib/saving.js` (the «Saved.» line, which stands above a save bar or a dialog's actions and never over them, and goes at the next change or with its page; and the time), `formActions(primary, { msg })` in `lib/ui.js` (a dialog's Cancel and main button with the save state, and above them what Save answers, written in `msg`).

Above a list, a row of filters is marked `filters` (`class: "row filters"`), and a filter without a visible name is
`filterField(name, control)` of `lib/filters.js`: on a wide screen its first choice or its placeholder says what it is;
on a phone its name stands over the field, as wide as the list below. `{ short: true }` where the placeholder shows
whole on a phone: the name then comes only with very large text. Two days of one period go in a `filter-days`. No page
styles its own filters.

In a list, `rowAction(icon, text, props)` in `lib/ui.js` draws one action of a row: its icon on every screen, its word as
its name for screen readers and, for the eyes, over it on hover, on keyboard focus and under a finger that stays on it (`lib/tip.js`). The names of the
icons are `ICONS`' in the same file: the same action has the same icon on every page. What deletes, removes or revokes
passes `danger: true` (red once pointed at) and asks first. An action no icon says by itself goes behind `rowMenu`'s «⋯»
with its word, or keeps its word as a plain `btn`. Every row of a list shows the same actions in the same places. Actions of `rowAction` in one `td.row` stay on one line in
a card of 40rem or more (admin.css), the other columns wrapping first; in a narrower one they may wrap. A row outside a table marks the group of its actions `row-acts`: they
look the same there. `cardColumns(main)` in `lib/columns.js` lays a page of cards out in
two or three columns that end together on a wide screen; Settings uses it. On a phone `foldCards(main)` in
`lib/foldCards.js` makes each card of a page its title and one line on how it stands, opened by a tap on the title;
Settings alone uses it. A card needs an `h2` as its first child, and says something wrong or waiting with the usual notices. What waits for the person to act (a request, a
recovery that starts by itself, an operator who can make changes now) carries `data-waits`, with the line to say as its
value, or empty where its own text says it: its card and its row are then open when the page opens, the first of them in
view, and closed they say it in the warning colour.

A group of fields under one name (a price in and out) is a `fieldset.fm-group` with a `legend`, holding a `row()`.
A row holds at most two fields: with three, a narrower screen would leave an empty cell on the second line. A field
that stands alone with a short value is `narrow()`, not half of a row with nothing beside it.

## Example: «Connect a model»

Before (1.0.54): sixteen controls at once. «Kind of server», then «Name» with a hint saying where it shows; the model
empty, at half width next to an empty cell; «Load the server's models» to press; two empty prices with no currency;
«?» beside a label in one row, at the far end of a hint line in another, alone under a paragraph in a third; the
aliases with «support» as placeholder and «For example support.» under it; «Private» disabled with its reason at the
bottom; «Outside the EU» only as the value of «Where it processes the data».

After: **Provider** and **Model** side by side, **API key**, **Test the connection**; for a server other than Claude
also **Server address**. The recommended model is chosen («Claude Opus 5.5 (recommended)»), from the models the
console knows plus **Other…**; once a key is pasted the list is the server's own. A note under the provider says the
data is processed outside the EU. Everything else is under **Advanced settings**: **Name** (the model's name until
changed), **Used for** (Private's reason next to it), **Approved for confidential data**, **Where it processes the
data**, **Price per million tokens** (In/Out, the provider's list price in USD for a model the console knows), **AI
marking** and **Available until** side by side, the context window and images for other servers, **Use this model**.
