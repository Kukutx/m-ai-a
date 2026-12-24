# Theming

The widget's look is built from **design tokens** (CSS custom properties), **presets** (named bundles of tokens
and layout variants) and an **accent colour**. Everything can be changed without touching the widget's code, so
the assistant can match any site: a public administration portal, a shop, a SaaS product, an intranet.

## Quick start

```html
<!-- A preset, and the site's own brand colour -->
<script src="https://assistant.example.com/widget/loader.js" data-widget-id="wgt_…"
        data-preset="institutional" data-accent-color="auto" async></script>
```

| Attribute | Values |
|---|---|
| `data-preset` | `default`, `institutional`, `minimal`, `rounded`, `mascot` |
| `data-accent-color` | `#rrggbb`, or `auto` to read the site's brand colour |
| `data-accent-probe` | Element read for the brand colour, as `tag.class.class` (default `.btn.btn-primary`; empty = none) |
| `data-mode` | `light`, `dark`, `auto` |
| `data-z-index` | Stacking order of the button and the hint, `0` to `2147483647` |
| `data-z-index-open` | Stacking order of the open panel, `0` to `2147483647` (default 2147483646, above accessibility and cookie widgets) |
| `data-offset-x`, `data-offset-y` | Distance in px (`0` to `400`) of the button from the side and the bottom of the window. The open panel keeps at most 20px from the top; where less than 480px are left above a raised button, it comes down over the button (1.0.49) |

The same options exist in `window.MAiAConfig` (`preset`, `accentColor`, `accentProbe`, `mode`, `zIndex`,
`zIndexOpen`, `offsetX`, `offsetY`) and, except the probe, in the widget's settings (`theme`). An option on the page wins over
the setting. All embed attributes: [README](../README.md#embed-it).

## Presets

| Preset | Look |
|---|---|
| `default` | Neutral, rounded cards, the panel radius set in the console. |
| `institutional` | Public administration (Bootstrap Italia): header in the brand colour and, on top of everything else of 1.0.54, the look it had up to 1.0.53 (`styles/institutional.ts`): 4px radii, a square field with the orange focus ring, suggested questions as list rows, section headings in capitals in the brand colour, answers in full-width boxes, the welcome picture above the greeting; feedback as icons (text buttons with `feedbackStyle: text`), author and time under the visitor's messages ("You · 11:39"), headings on the start screen, Titillium Web when the site loads it, else the system font. Reads the brand colour from the site unless an accent is given (Bootstrap Italia's `#0066CC` when the site has none, since 1.0.54), and darkens it if white text on it would not reach 4.5:1. z-index 1035. |
| `minimal` | Small radii, light shadows, lighter type. |
| `rounded` | Large radii, soft shadow, the visitor's messages in the brand colour. |
| `mascot` | A character (1.0.55): its picture on the button, with the button text beside it, 64px; its mark in a header in the brand colour (40px, whole, on the disc in the panel's colour, as `headerIconUrl` below) and beside the answers; the character above the greeting on the welcome page, up to 120px high (less on a short window, 96px on a phone). 14px radii, a deeper shadow; the accent darkened if white text on it would not reach 4.5:1 (`styles/mascot.ts`). The pictures are the widget's own (`iconUrl`, `iconUrlAnimated`, `headerIconUrl`, `messageIconUrl`, `welcomeImageUrl`), else the installation's (`WIDGET_MASCOT_*`, [configuration](configuration.md)), which the server puts into the public config; the button style, its size and the welcome page apply where the widget chose none. A page asking for it with `data-preset="mascot"` gets the whole look on any widget (the loader asks the server with `?preset=mascot`), its own pictures still first. |

A preset is data only (`packages/widget/src/presets.ts`): tokens, layout variants and a few flags.

| Field | Meaning |
|---|---|
| `tokens`, `dark` | Token values in light and dark mode. |
| `header`, `suggestions`, `messages`, `feedback`, `meta`, `sections` | Layout variants (below). |
| `zIndex` | Stacking order of the button when the generic default (2147483000, above everything) is wrong for the sites it targets. |
| `zIndexOpen` | Stacking order of the open panel. No built-in preset sets it: the default (2147483646) suits every site. |
| `accentFromHost` | Without an explicit accent, read the brand colour from the site. |
| `accessibleAccent` | Darken the accent in small steps until white text on it reaches 4.5:1. |

To add a preset, add an entry to `PRESETS` in `presets-full.ts`; the parts the loader needs before the chat UI
exists (launcher tokens, `zIndex`, the two flags) go in `PRESET_BASE` in `presets.ts`. `zIndexOpen` stays in `PRESETS`:
only the open chat uses it. Then add the name to the protocol (`WidgetPreset`) and the console.

### Why 1035 for `institutional`

Measured on a Bootstrap Italia portal: above the sticky header (1020) and fixed bars (1030), below offcanvas menus
(1040/1045), modals (1050/1055) and cookie banners, which must cover the button. The generic default stays very
high for sites that never set a z-index. Order: `data-z-index` > saved `zIndex` > preset > 2147483000; `0` is a
valid value.

### The open panel

The open panel has its own level, in the same order: `data-z-index-open` > saved `zIndexOpen` > preset >
2147483646. Accessibility and cookie widgets often sit very high (up to 2147483645): they can cover the button, for
a few seconds after each page load (a tooltip) or for good on phones (their buttons and badges). A visitor who
opened the chat wants to see it, so the panel stacks above them in every preset. 2147483646 leaves the maximum
(2147483647) to anything a site must keep above the chat; on a tie, the element later in the page is on top, and
such widgets are usually added after the chat, so a full-page colour filter one adds at 2147483646 still covers
it. The panel's menus and dialogs are inside it and stay above it. On a phone the open panel fills the screen and
the button is hidden; the panel's close button and the phone's Back button close it. An inline chat
(`data-target`) is part of the page and keeps the button's level. To keep a cookie banner or the site's
modals above the open chat, as before 1.0.43, set `zIndexOpen` to the button's level (1035 with `institutional`).

## Accent colour

Order of precedence:

1. `data-accent-color="#…"` (or `accentColor` in `MAiAConfig`);
2. the site's brand colour, with `data-accent-color="auto"` or a preset that asks for it (`institutional`), the
   first found of:
   1. `--ga-brand` on the page's root element (`:root { --ga-brand: #0b5d1e }`): set it to choose explicitly;
   2. `--bs-primary`, `--primary`, `--color-primary`, `--theme-primary`;
   3. the background of a hidden `.btn.btn-primary` element, created once and removed at once (sites that compile
      their colour into Bootstrap's buttons, as Bootstrap Italia themes do). `data-accent-probe` changes the
      selector;
   4. `<meta name="theme-color">`.

   Bootstrap's stock blue `#0d6efd` ("not customised") and near-white colours (a white `theme-color`) are skipped;
3. the colour saved in the console;
4. the default, M-AI-A's teal `#0b7f86`.

Text on the accent is near-black or white, whichever has the higher contrast; on the mid tones where neither reaches
4.5:1, such as `#3a8a3f`, it is pure black, which always does. With `accessibleAccent` (institutional) such an accent
is darkened just enough for white text instead. The console's widget form warns when white text on the accent stays
below 4.5:1, or when the accent has less than 3:1 against the dark theme's background (outlines, highlights). Links use the accent, darkened
or lightened until they reach 4.5:1 on every background they are drawn on (the panel and the box of answers, in
light and dark mode).

Reading the site's colour is cheap, so the chat UI reads it again when the panel opens: a site that changes its
theme while the page is open (contrast mode, dark mode) is followed.

## Design tokens

Set any token on the widget's host element from the site's own stylesheet. These rules win over presets and
console settings:

```css
[data-m-ai-a] {
  --ga-font: "Inter", system-ui, sans-serif;
  --ga-radius: 10px;
  --ga-header-bg: #0b3d91;
  --ga-header-fg: #ffffff;
  --ga-offset-x: 80px; /* leave room for another floating button */
}
```

A side offset (`--ga-offset-x`, `data-offset-x`) applies on phones too, where 96px puts the button near the middle
of the screen. Keep it for wide screens with a media query in the site's stylesheet, instead of `data-offset-x`:

```css
@media (min-width: 768px) { [data-m-ai-a] { --ga-offset-x: 96px } }
```

| Group | Tokens |
|---|---|
| Colour | `--ga-accent`, `--ga-accent-text`, `--ga-accent-link`, `--ga-focus`, `--ga-focus-halo`, `--ga-composer-focus` (border and ring of the text box while it has focus; default `--ga-accent-ui` since 1.0.54, `--ga-focus` before), `--ga-tint` (a light shade of the accent: the start screen's fade, a person's replies, link icons), `--ga-card-bg` (cards and quick replies), `--ga-bg`, `--ga-fg`, `--ga-muted`, `--ga-faint`, `--ga-border`, `--ga-surface`, `--ga-surface-2`, `--ga-code-bg`, `--ga-danger`, `--ga-shadow` |
| Type | `--ga-font`, `--ga-font-mono`, `--ga-font-size` (on touch screens and phones the text fields use at least 16px, so the page does not zoom in), `--ga-line-height`, `--ga-title-size`, `--ga-title-weight`, `--ga-heading-size`, `--ga-heading-weight`, `--ga-heading-color`, `--ga-label-color`, `--ga-label-weight`, `--ga-text-scale` (1.0.49: the factor of every text size, see [Fonts](#fonts)) |
| Shape | `--ga-radius` (all other radii derive from it: `--ga-radius-sm`, `--ga-radius-md`, `--ga-radius-bubble`, `--ga-radius-tail` (the bubble's corner by the picture), `--ga-radius-panel`, `--ga-radius-input` (a pill unless the radius is 0)), `--ga-radius-control`, `--ga-radius-pill`, `--ga-avatar-radius` (header icon on the solid header; round by default), `--ga-inline-radius` and `--ga-inline-border` (the frame of an inline chat, by default `--ga-radius` and `1px solid --ga-border`; `0` and `none` for a chat docked to the edges of a side panel, 1.0.50) |
| Layout | `--ga-width`, `--ga-max-height`, `--ga-offset-x`, `--ga-offset-y`, `--ga-z-index` (button and hint), `--ga-z-index-open` (open panel), `--ga-launcher-size`, `--ga-gap` |
| Header | `--ga-header-bg`, `--ga-header-fg`, `--ga-header-border`, `--ga-header-button`, `--ga-header-button-hover` |
| Messages | `--ga-user-bg`, `--ga-user-fg` (the visitor's bubble, the accent and its text colour by default since 1.0.54), `--ga-disclaimer-align`, `--ga-header-shadow` |
| Launcher | `--ga-launcher-bg`, `--ga-launcher-fg`, `--ga-launcher-radius`, `--ga-launcher-pill-radius`, `--ga-launcher-border`, `--ga-launcher-shadow` |

`--ga-z-index`, `--ga-z-index-open`, `--ga-offset-x`/`-y`, `--ga-accent`, `--ga-accent-text` and `--ga-focus-halo` are
written from the settings above; a site rule on `[data-m-ai-a]` still wins. `--ga-focus-halo` is the second tone of the
focus ring (white or near-black, whichever stands out from `--ga-focus`): the ring stays visible on any
background, a coloured footer included. If you change `--ga-focus`, set `--ga-focus-halo` too.

Dark mode has its own values for the colour tokens: target `[data-m-ai-a][data-ga-scheme=dark]`.

Before 1.0.45 the tokens were `--ea-*`, the host element `[data-embed-assistant]` and the variants `data-ea-*`.
Until 1.0.48 at the earliest the widget still reads each `--ea-*` token where no `--ga-*` one is set, and the host
element carries both attribute names, so a site's stylesheet keeps working; switch it to the new names. The classes
inside the widget changed from `ea-*` to `ga-*` in 1.0.45 with no alias: a script or test that selects them must switch.

## Layout variants

Attributes on the host element, set from the saved theme when it has a value, else from the preset. A site can
style them with its own CSS selectors, e.g. `[data-m-ai-a][data-ga-header=solid]`.

| Attribute | Values | Saved theme field |
|---|---|---|
| `data-ga-scheme` | `light`, `dark` | `mode` |
| `data-ga-header` | `plain` (default), `solid` (header in the brand colour) | |
| `data-ga-suggestions` | `cards` (default), `list` (rows with a divider) | |
| `data-ga-messages` | `bubble` (default: answers in bubbles on `--ga-surface`, 1.0.54), `boxed` (answers in a full-width soft box) | |
| `data-ga-feedback` | `icons` (default), `text` (text buttons) | `feedbackStyle` |
| `data-ga-meta` | `none` (default: the time under the visitor's messages), `name-time` ("You · 11:39"). In both, every message has a muted line under it: "Name · AI · 11:39" under the assistant's answers, "● Marco · 11:39" under replies by people on the team | `messageMeta` |
| `data-ga-meta-show` | `hover` (default, 1.0.50): the line under a message shows while the pointer is on the message, while it has the focus, or after a tap on it (a tap elsewhere hides it), in its place, so nothing moves (beside the icons it takes no room of its own); screen readers always read it. The line under a reply by a person on the team and "not sent" always show. `always`: always shown. In both, since 1.0.54, an answer's line sits in the row with its copy button: after the icons, or with `feedbackStyle` `text` at the start of the copy button's part, which goes under the rating question when it does not fit beside it. It comes once the answer is written: while it is written there is none, and an action waiting for the visitor's approval keeps it under its card. The assistant's name shows whole or not at all: where it does not fit beside the AI tag and the time, the line reads "AI · 21:05". The AI tag and the time stay together, whole: where they do not fit beside the icons (very large text, a date in the time), the line goes under them. A person on the team keeps their dot and name, the name cut with "…" where it is long and whole on hover. Shown always, the line goes under the icons when it does not fit beside them; with `text`, the line and the copy button stay on one row. Without a copy button (a failed or stopped answer, a person's reply) it is the message's last part, as under the visitor's questions | `messageMetaShow` |
| `data-ga-sections` | `false` (default), `true` (headings on the start screen, with `welcomeStyle: hero`) | `sections` |

The host element also carries `lang` (the language of the button and the hint, see [Languages](#languages)) and `data-m-ai-a`.
In code: `resolveVariants(state)` in `theme.ts` returns the same values; the comment at the top of that file is the
reference.

## Start screen and header

Saved per widget (console, or `theme` in the admin API). Empty or absent means the preset's default.

| Field | Meaning |
|---|---|
| `subtitle` | A line under the title in the header (up to 80 characters). |
| `welcomeStyle` | How an empty chat starts (1.0.50). `bubble`: as a conversation. The greeting is the assistant's first message, drawn as its answers are (with `messageIconUrl` beside it), `intro` a second one, and the suggested questions are quick replies under them, without a heading on screen (screen readers hear `suggestionsTitle` or "Frequently asked questions"); `welcomeImageUrl` is not drawn. After the first question the greeting stays at the top of the conversation. `hero`: the start screen of 1.0.49, the picture beside the greeting as a heading (above it until 1.0.53), the lists under their headings. The help center's Home tab is always `hero`. Not saved (widgets saved before 1.0.50): `hero` for a widget with a `welcomeImageUrl`, which keeps its start screen and picture, else `bubble`; the admin API and the public config return that value, and the console shows it. |
| `intro` | A paragraph under the greeting (up to 300 characters); with `welcomeStyle: bubble`, a second message after it. |
| `suggestionsTitle`, `linksTitle` | Headings over the suggested questions and the links, instead of the built-in "Frequently asked questions" / "Useful links" in the visitor's language ("Online services" for an organization whose type is public administration, 1.0.55; up to 60 characters). |
| `icon`, `iconUrl` | Icon of the button and the header: `chat` (default), `help`, `support`, `sparkle`, or `brand` for the organization's logo from the console look, served by the assistant server ([api.md](api.md#widget-icon)); `iconUrl`, a square image at an `https://` address. An image that cannot be loaded shows the built-in icon. An image on another host is requested from that host on every page view, which sees the visitor's IP address; the built-in icons and the logo make no request to another host. |
| `headerIconUrl` | The chat header's own image (an `https://` address, 1.0.49), in place of the icon or `iconUrl` there; the button keeps its own. While a person of the team answers, a person's icon stands in its place (1.0.59), as beside their replies no picture of the assistant shows. Shown whole on a round disc in the panel's colour, 40 px (1.0.54; 34 px without a disc before), so a picture in any colour stays visible on any header. One that cannot be loaded leaves the header as without it: `iconUrl`, then the built-in icon. Absent: as before. |
| `messageIconUrl` | A small round image (an `https://` address, 1.0.49) beside each answer of the assistant and its "writing" dots, 28 px at the top of the answer, which with its sources, cards and buttons starts after it; not beside a person's replies, the visitor's questions or notices. Also beside the greeting with `welcomeStyle: bubble` (1.0.50). `messageAvatar: hide` (1.0.50) leaves it out everywhere, and the answers take the whole width. One that cannot be loaded goes from every answer, and later answers come without it. Absent: as before, no image. |
| `welcomeImageUrl` | A picture beside the greeting on the start screen with `welcomeStyle: hero` (an `https://` address, 1.0.49), at the start of the line, 56 px high and at most 112 px wide (1.0.54; above the greeting and up to 96 px high until 1.0.53), so the suggested questions stay in view; a short greeting sits in the middle of its height, a long one reads as a paragraph in the text's size beside it. None in a window at most 480 px high. Decorative: no alternative text. One that cannot be loaded keeps its room on the start screen already shown, so nothing moves (1.0.55), and is left out when the start screen is drawn again. Absent: as before. |
| `font`, `fontStack`, `textSize` | The chat's font and text size (1.0.49), see [Fonts](#fonts). |
| `links[].icon` | Icon of a link: `link` (default), `doc`, `calendar`, `user`, `alert`, `phone`, `mail`, `pin`. |
| `privacyUrl` | The privacy notice, linked in the chat's menu (1.0.56) and in the line under the input box, when there is one (`aiNotice`). Not the same as `notice` / `noticeUrl`, which is an announcement. |
| `privacyAck` | `{ enabled, texts, reaskDays, alsoBefore }`: visitors acknowledge the privacy notice before their first question or file, in a short block above the input box (not a consent); `alsoBefore` (`conversation`, `search`; none by default) asks for it before a new conversation or a search too. Needs `privacyUrl`. See [api.md](api.md#privacy-acknowledgement). |
| `aiNotice` | Where the AI notice shows (1.0.56). Its text is the assistant's `disclaimer`, else the widget's own in the visitor's language. `start`: once, under the greeting; a chat that opens on a conversation has it as its first line; nothing stands under the input box. `always` (absent, as in widgets saved before 1.0.56): under the input box, with the privacy notice link. `off` (a new widget): not shown; a small "AI" tag stands beside the assistant's name in the header, before the first answer too, in the visitor's language, and no setting or text removes it; it leaves only while a person answers (with it the name may take three lines, and one of more than 24 characters is written one step smaller, so the tag cuts none of it). Over the admin API a theme sent without `aiNotice` keeps the widget's. A notice the product wrote (the widget's own, a template's or a new assistant's saved unchanged) is shown short, and a press shows the whole text; a text of yours, the page's `strings.disclaimerDefault` too, is shown as written. The "AI" tag under each answer is always there. |
| `humanNotice` | The line under the input box while a person of the team handles the conversation (1.0.55; one line, up to 200 characters, a version per language in `texts`), for example which documents to send. Absent or null: the built-in line in the visitor's language («A person from the team is answering you, not the AI.»). The privacy notice link follows it; it goes away when the assistant answers again. |
| `feedbackStyle`, `messageMeta`, `messageMetaShow`, `sections` | Layout variants (above). |
| `resumeConversation`, `resumeAfterMinutes` | Opening the chat again with a conversation on this device (1.0.50): `new` (absent, since 1.0.54), `ask` or `continue`, see [privacy](privacy.md#opening-the-chat-again). |
| `keepAskQuestion`, `keepAskText`, `keepAskYes`, `keepAskNo`, `keepAskReplaces` | The texts of the question at the first close (`features.keepAsk`, 1.0.55), instead of the built-in ones in the visitor's language: the question (up to 140 characters; `{n}` stands for the days kept), the line under it (300), the two buttons (40 each), and the line added when keeping it replaces the conversation kept before on the device (140; also after **Keep** in the menu). The line on the server's own keeping and the privacy notice's link always follow. Keep the advice to choose Yes only on one's own device. With a request left for the team (1.0.56) No deletes nothing, so a text of its own must not promise that. Versions in other languages: `texts`, as for the other texts. |
| `zIndex`, `zIndexOpen`, `offsetX`, `offsetY` | Stacking and position (above); an embed option wins. |

**Pictures in the site's colour (1.0.49).** An SVG for `headerIconUrl`, `messageIconUrl` or `welcomeImageUrl` whose styles read the CSS variable `--maia-colore` or `--ga-accent` (the M-AI-A mark's `colori-comune` files do: the ring, the dot and, in the white version, the eye's light) is drawn in the widget's accent colour, the one the button and the header use, so a new accent, a preset or the host page's own `--ga-accent` recolours it with nothing else to change, also when the accent changes on the page (an accent read from the site, the system's dark mode). In the header it stands on a round disc in the panel's colour (1.0.54), so it keeps the accent there too, also on a header in the accent (1.0.52–1.0.53 drew its parts in the header's text colour instead). Beside the answers and above the greeting it keeps the accent. An `<img>` keeps the page's CSS variables out, so the widget reads the file once per page, writes the colour on its root element and shows it from a `data:` address; as an image it still runs no script and loads nothing else. Only files on the assistant's own server or on the page's own site are read for that (a plain logo elsewhere would cost every page view a refused request): put such a file on one of them. A file on the assistant's server needs its host to allow cross-origin reads (`Access-Control-Allow-Origin`), and a page with a Content Security Policy needs `data:` in `img-src` (the assistant's host is already in its `connect-src`); where either is missing, for a file elsewhere, and for any other image (PNG, WebP, an SVG that reads neither variable), the file is shown as it is, in its own colours. Pictures such as PNG photos or the 3D mascot cannot be recoloured: use the white (`bianca`) version, which reads on any colour, or a file made for that colour; the button's picture sits on a disc and ring drawn in the accent by the widget itself.

The three pictures have no page attribute; they need nothing else from the widget (no extra file) and keep their size
while they load, so nothing moves when one comes late. Use still images: the widget adds no motion to them, so an
animated one would move also for visitors who reduce motion. Like `iconUrl`, an image on another host is requested from
that host, which sees the visitor's IP address, and a site's Content Security Policy must allow it (`img-src`).

## Button styles and hints

Saved per widget since 1.0.47 (console: *Icon of the button and the header* and the hint fields; or `theme` in the
admin API). There is no page attribute for them. A widget that sets none of them looks and behaves as before, and its
page loads nothing more; a value that changes nothing counts as not set, and the server leaves it out of the public
config: the size 56, the hint once, no hover, a moving image without a still one, the round style without a button text
in any language, the pill with one in every language, the hint on hover without a hint message in any language, and
the rotating hint while there is no suggested question to show (the hint message then shows once, as before). While
the widget is paused, the hint settings count as not set (no hint shows then); while it is hidden, all five do. So the
hint on hover needs a hint message saved with the widget (a page's `data-teaser` alone does not turn it on), and a
page's own button text (`data-launcher-label`) makes the button a pill, or round when empty, as before, whatever the
other languages hold: in the visitor's language the pill with a saved button text, or the round style without one,
counts as not set.
A widget that sets one of them loads one small extra file next to the chat UI (`launcher.<hash>.js`, about 6 KB
compressed) once the config is read, and shows the button when it is there, 3 seconds at most: after that, or if the
file does not load (a Content Security Policy that does not allow it, a network error), that page view shows the button
and the hint as without these settings, and a file that comes later is ignored.

| Field | Meaning |
|---|---|
| `launcherStyle` | `icon`: round, the button text only names it. `pill`: the icon and the button text (without one, the built-in name in the visitor's language). `avatar`: the image (`iconUrl`) fills a round button, with a ring in the accent colour; an image that is not square shows whole, its corners too, inside the ring, on white. `avatar-capsule`: the round image with the button text in a pill tucked under it, with a thin line in the accent colour under the text growing towards the image (one line; hidden where the screen is narrow). The image stays in the window's corner, also on a right-to-left page, the bubble on its page side. Absent: as before, round, or a pill when there is a button text. A button with text (`pill`, `avatar-capsule`) shows its hint beside it in the text's place, never a second bubble above it (1.0.50); a round button without text shows it above, as before. With `teaserOnHover` (absent: on for `avatar-capsule`), the pointer on such a button (or keyboard focus) brings the hint into the pill, in the text's place, growing from the text's width; a line that comes under a resting pointer stays there, and a press on a line that came less than 0.4 s before opens the chat instead of asking it (it was meant for the text). Without it the pointer changes nothing. A hint closed under the pointer comes back only after the pointer has left. The button text and each line of the hint run in the direction of their own text (an Italian hint on a right-to-left page ends with its question mark on the right). |
| `launcherLabelMode` | `always` (as without it) or `hover`: with `pill` or `avatar-capsule`, the button text shows only while the pointer is on the button or it has the keyboard focus; the button is round otherwise. |
| `launcherSize` | `56` (as without it), `64` or `72` px. Sets `--ga-launcher-size`. |
| `teaserMode` | `once` (as without it): the hint message once per tab. `rotate`: the hint message, then the assistant's suggested questions in the visitor's language (at most 6; while only quotes answer, those the sources answer), 4 seconds each, then 8 seconds without, at most three rounds, on the first page of the tab only (a reload too keeps the button still; a new tab rotates again). One line fades out before the next fades in, and the pill eases to the size of each one (1.0.52). A line stays while the pointer is on the hint or the focus is in it. Once the pointer or the focus has come onto the button or the hint, the rounds are over: left, the hint finishes its line (a second at least) and goes, and no new line or round starts by itself. A question in the hint is described to screen readers as sent to the virtual assistant when pressed. A click on the hint message opens the chat; a click on a question asks it, as `MAiA.ask()`; either way the hint goes at once, for the rest of the tab. With fewer than two lines nothing rotates: the one line shows once, as with `once` (the hint message, or a question alone without one). A widget for signed-in people only shows the hint message alone. |
| `teaserOnHover` | `true` (absent: on for `avatar` and `avatar-capsule` since 1.0.52, where `false` turns it off): the pointer on the button or the keyboard focus on it brings the hint, also on later pages of the tab and after its × or its rounds. It is the same sequence as the rotation (with `rotate` the hint message and the questions, else the hint message), each time going on from the line after the last one shown (on a later page too: the tab keeps the number of that line), so the same line never comes back twice in a row; while the pointer or the focus stays on the button the lines change every 4 seconds once through, then the last one stays for as long as they stay (under reduced motion the line it brought stays, without changing). On the hint itself the line stays. When the pointer and the focus have left, the hint finishes its line (a second at least) and goes; Esc hides it at once. Brought this way before its delay ended, it counts as the hint shown: nothing comes by itself after it. Closed with its × or Esc, from the keyboard, the mouse, a touch or a screen reader alike, it shows again only when the pointer comes onto the button again or the button gets the focus again. Beside a picture with text the hint takes the text's place, so the pointer on the text brings it there: a question shown is asked when pressed, as anywhere in the hint, once it has been legible for half a second (after its fade: about 0.75 s after the hint came, 0.8 s after a change of line), whether the pointer moved or rested on it; a press before that, meant for the button's text or the line before, opens the chat. From the keyboard a press asks it at once. Without it (`false`, or absent for `icon` and `pill`), nothing comes or changes by itself under a pointer resting on the button or with the focus on it: the rotation waits until they have left. A touch does not show it. |
| `teaserPlacement` | `above` (as without it): the hint above a round button. `beside`: in the pill beside the button, in place of the button text while it shows, so two prompts never show together; a button with text always places it so (1.0.50). |
| `teaserClosable` | `false`: no × on the hint, whatever its mode, nor on the text always shown beside a picture (1.0.52; a rotating hint had its × before). Esc still closes the hint, its lines pause while the pointer is on it or the focus in it, and they stop by themselves after their rounds (WCAG 2.2.2). On a screen that can be touched (`(any-pointer: coarse)`: phones, tablets and laptops with a touch screen, also one that becomes one), the hint keeps its ×, with a target of about 44 px: a finger cannot hover to pause its lines, nor press Esc. Absent or `true`: as before. |
| `iconUrlAnimated` | The same picture as `iconUrl`, moving (an `https://` address, for example an animated WebP that plays once). Shown in place of the still image for the first 5 seconds after the page loads, on the first page of the tab only; a hint, the rotating one too, or the pointer does not bring it back (a mascot that jumps again reads as a button that floats). Without `iconUrl` it is not used. |

Motion stops by itself or with one action ([WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide)):
what starts by itself happens once in a tab. Once a hint has shown (the rotation's first line, or the single hint), or
the hint's × (or Esc while the focus is in the widget) or opening the chat ended it, later pages of the tab show the
still button, without the rotation or the moving image; the hint's × and opening the chat also end them on the page.
With the system setting to reduce motion, nothing moves or cycles: the hint shows one line for its time (4 seconds),
at once, then goes and the button's text comes back; each hover or focus brings the next line, which stays while the
pointer or the focus is there; the single hint of `once` stays as before; the moving image is never loaded. A rotating hint is not announced to screen readers line by line; the single hint of `once` is, as before. With these settings the hint comes from under the button (opacity and a 12 px slide with a slight scale, 0.24 s) and goes back there (0.18 s) before it is removed; in the text's place it grows from the text's width and shrinks back to it, and the text comes back with a fade. Under reduced motion all of it is instant (turned on while the page is open, the moving image stops at once and the line on screen is the last one that comes by itself), and no timer runs while the tab is hidden, also for a page opened in a background tab.
With these settings, a hint closed from the keyboard with the focus in it (its × with Enter, Space or a screen reader,
or Esc) gives the focus to the button, without the greeting on focus, as closing the chat does; closed with a click, it
leaves the focus as before.
The picture with text (`avatar-capsule`, the text always shown) has a × of its own at the end of the text, next to
the picture, named for screen readers after the text it closes («Dismiss: Ask the town»). Pressed, the text goes for
the rest of the tab and the button stays round; the hint ends too, shown or still to come. On screens 575 px wide or
less the picture shows alone, without the text or its ×. A picture button grows by 5 % under the pointer, with a
deeper shadow; it does not move up or down. A transparent picture stands on a disc in the button colour inside the
accent ring, so one file serves every portal colour.
No hint shows, with these settings or without them, while the widget is paused (it would invite a question the chat
does not answer), on a page that opens the chat at load (`data-open`, `MAiAConfig.open`), or on a page that sets an
empty hint (`data-teaser=""`, `MAiAConfig.teaser: ""`): that page's way to show no hint at all, the rotation and the
hint on hover included.

## Languages

The widget's own texts (buttons, labels, notices) exist in thirteen languages: `en`, `it`, `zh`, `es`, `fr`, `de`,
`ja`, `pt`, `sl`, `ro`, `sq`, `ar`, `uk`. English is in the chat UI file. Each other language is a file next to it, `i18n/<code>.json`, fetched
only for the language in use: the loader asks for it together with the chat UI, so the panel opens in that
language. If the file cannot be read, the widget's own texts are in English; nothing else changes.

The texts written in the console (greeting, suggested questions, links, notice…) can have versions in other
languages (`texts` in the [API](api.md)). Without versions the widget behaves as before: one set of texts, the
interface in the first language of the order in [configuration](configuration.md) that it has. With versions:

- **Languages offered:** the language of the main texts and each language with a version that the widget has
  texts for.
- **Which one:** the first offered of the visitor's choice, `data-locale`, the page's `<html lang>`, the browser's
  languages, then the main texts' language. A site whose `<html lang>` is wrong sets `data-locale`; a visitor uses
  the menu.
- **The menu:** the header's ⋯ menu gets a "Language" group, each language named in its own words ("Italiano",
  "English"), the one in use checked. Choosing one shows the interface and the start screen in it at once; a
  conversation on screen stays as it is. The choice goes with each question (the page context's `locale`) and is
  kept in the browser as `m-ai-a:<widgetId>:lang`, where the widget keeps the conversation (local or
  session storage), and dropped with the visitor's other data when someone else signs in or the visitor signs out.
- **Texts:** each field of the version, or the main text without one. Suggested questions only in their own
  language (a question in another language would bring an answer in that language); links are replaced as a
  whole.
- **The page still wins:** `data-launcher-label`, `data-teaser` and `MAiAConfig.strings` stay over the
  saved texts.

The host element's `lang` follows the language in use. Hosting the widget files yourself (a CDN): copy the whole
`dist/` folder, `i18n/` included; have the CDN send `Access-Control-Allow-Origin` for these files (`*`, as the
server does, or each embedding site's origin), because the chat UI and the language files are read from the site's
page in CORS mode (without it the chat UI does not load and the interface stays English); and allow their origin in
the page's `connect-src` as well as `script-src` ([security](security.md#what-a-pages-csp-must-allow)).

A new interface language is a file `packages/widget/src/i18n/<code>.ts` (`satisfies Strings`, so a missing text
fails the build), its line in `i18n/index.ts`, and the loader's two texts (the button's name, the hint's close
label) in `i18n/launcher.ts`, which the build also asks for. The server needs its own file too (its
`i18n/languages/`); a test checks that the lists agree.

## Fonts

The widget never downloads fonts (no third-party requests, no GDPR question). `--ga-font` lists the families
to use; a family is used when the site has loaded it (for example Titillium Web on Italian PA sites), otherwise
the next one applies. Every preset ends with the system font (`system-ui`, then each platform's own and CJK fonts).

Saved per widget (1.0.49; console: *Widgets → Edit → Font* and *Text size*):

| Field | Values |
|---|---|
| `font` | `preset` (absent): the style's font. `site`: the font of the page the chat is on (the `font-family` of its `<body>`, read when the widget starts). `system`: each device's own interface font. `custom`: the families in `fontStack`. In every case the system font follows as the fallback. |
| `fontStack` | With `font: "custom"` (required then, ignored otherwise): family names separated by commas, each plain (letters of any script, digits, spaces, hyphens, underscores; not starting with a digit) or in matching quotes (also dots), up to 200 characters, e.g. `"Titillium Web", Arial`. Nothing else is accepted (`400`), so the value cannot break the widget's CSS. The site must load a web font itself; the widget loads none. |
| `textSize` | `small` (×0.9), `normal` (absent, ×1), `large` (×1.125), `xlarge` (×1.25): every text of the button, the hint and the chat. |

Every text size is also multiplied by the visitor's own browser text size: the browser's default font size
(`font-size:medium`, 16px unless the visitor changed it) divided by 16, from 0.75 to 2. A page's own root size
(`html{font-size:62.5%}`) changes nothing. Most visitors (a 16px default, no `textSize`) see exactly the sizes of
1.0.48. Both come together in `--ga-text-scale`, which a host page can still set itself
(`[data-m-ai-a]{--ga-text-scale:1.1}`); the sizes themselves stay in `--ga-font-size`, `--ga-title-size` and
`--ga-heading-size`. A value that changes nothing (`preset`, `normal`, a `fontStack` without `custom`) is left out
of the public config, so the config of a widget without them is as before.

### Larger text chosen by the visitor

With `features.largerText` (1.0.55; console: *Widgets → Edit → Messages → Reading aids*; not saved, it is on with the
`institutional` preset the widget shows, the embed's `data-preset` or else the saved one, and off with the others), the
chat's menu offers **Text size**, before the languages: normal, large (×1.15) or extra large (×1.3). The choice is kept
on the visitor's device with the widget's other data (in the tab only with `storage: "session"`; for the page only
where the browser blocks the site's data) and applies on the next pages too. It sets `data-ga-text` (`large`, `larger`; absent for normal)
on the host and `--ga-reader` to the factor, which multiplies the panel's text sizes (`--ga-fs`, `--ga-fs-sm`,
`--ga-fs-xs`, `--ga-fs-heading`) on top of `--ga-text-scale`, and the few sizes set in pixels (the AI notice's cap,
the Help article's and the memory's headings); the header's title, the button and its hint keep their size. A menu
taller than the room under the header scrolls inside the panel.
Its code, with that of answers read aloud (`features.readAloud`: a speaker button beside each answer's copy button,
read by a voice installed on the device, in the answer's language when the server says it), is a file of its own,
`access.<hash>.js` (about 8 KB, 3.5 KB gzip), which
the chat UI fetches only for a widget that offers one of them.

## Stylesheets

All widget CSS lives in its Shadow DOM, written as constructed stylesheets (`adoptedStyleSheets`), so a strict
Content Security Policy does not block it; older browsers get `<style>` elements with the page's nonce. Code that
adds CSS uses `setStyle(root, name, css, first?)` from `theme-base.ts`: one sheet per name, replaced in place;
the sheet written last wins, `first` puts base styles before everything else. Sheets in use: `base` (chat UI
styles, first), `launcher` and `base-theme` (loader), `theme` (full theme, last). Details:
[security.md](security.md#host-pages-and-content-security-policy).

## Development notes

- `packages/widget/test/theme.test.ts` checks that every token used has a default, that presets only set
  declared tokens, the colour and contrast rules, the accent and z-index precedence, the variants and the
  stylesheet helper; `loader.test.ts` the embed options and hostile pages; `client.test.ts` the storage;
  `i18n.test.ts` the language files, the choice of language and the texts of each language.
- In DevTools, select the `[data-m-ai-a]` element: its attributes show the variants, and
  `$0.shadowRoot.adoptedStyleSheets` the stylesheets by name (`gaName`).
- The server keeps the widget files in memory: after `pnpm --filter @m-ai-a/widget build`, restart the
  server (`docker compose restart server`) to serve the new build.
