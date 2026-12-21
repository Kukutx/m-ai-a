### New

- **An optional frame around both consoles.** **Settings → Console frame** sets, for the whole installation, a band on top with one or two logos, the console in a box on a background picture (with its own picture for the dark theme, or none there), and a footer with a short text and a logo. It is off until **Show the frame** is ticked, and the sign-in page never shows it. The band takes the theme's primary colour, or a colour of its own that carries white text at 4.5:1 (the form warns while choosing, the server refuses less). The box keeps the console's own width and the Inbox its height; on a phone the band is the top bar with its first logo, with no picture and no box, and the footer comes after the page. Both consoles read the same values and one stylesheet (`@m-ai-a/tokens/frame.css`). Pictures are PNG, JPEG or WebP, a background up to 512 KB and a logo up to 100 KB, and each logo needs its name, read out in its place. They are kept without what they say besides the picture (EXIF and its GPS position, XMP, comments, PNG text), and served from `GET /auth/frame/{slot}`: public like the sign-in page's pictures, but while the frame is off only at the versioned addresses the settings give, so a frame being prepared is not published. On an installation shared by several organisations only its operator sets it, through `PATCH /v1/platform/console-frame`, as for the sign-in page. A frame an organisation saved while it was the only one shows in that organisation's console only; one the operator saved shows in every organisation's. On a narrow window the menu button on the band keeps a focus ring and a hover in the band's colours. API: `GET` and `PATCH /v1/admin/settings/console-frame`; `GET /v1/admin/me` carries it under `brand.frame`.

### Changed

- **The classic console's sign-in page is calmer.** The page is one flat surface. On computers the picture beside the form stands, smaller and still, on a quiet panel of the primary colour with the form's top and bottom (also when a step makes the form taller); the form's card has a thin border and a small shadow. The installation's background goes into that panel, faint behind the picture or as the panel's content without one, instead of across the page, where a picture could sit behind the texts; the setting is now **Background beside the form**. The line over the title is plain text in the primary colour instead of a filled label, the key beside **Altri modi per accedere** has no tile behind it, and the speech bubble and the glow are gone. From 1400 px the texts, the form and the panel are one group of at most 1280 px in the middle, instead of spreading to the window's edges. Without a picture or a background the texts and the form stand side by side. Tablets and phones keep their layout on the flat page. The logos, texts and pictures an installation sets are unchanged.
- **The new console's sign-in (preview) follows the same calm look.** One centred group of at most 1280 px on wide screens; no filled label, icon tile, speech bubble or glow; the two-step step shows the account the password was given for, with **Cambia account**. The set-password page (`#/set-password`) opens in the new console and focuses its first field.

### Fixes

- **A password reset link opens the console it was asked from.** A reset asked from the new console (preview) opens it, and one asked from the classic console opens that one, as before; with the preview off every link opens the classic console.
- **The current menu entry is readable in every theme and with any organisation colour.** Its text reached 4.12-4.44:1 on what the classic console paints under it in the institutional theme and with several organisation colours; it now reaches 4.5:1, and the theme test checks that painted pair for every theme, scheme and colour.
- **The console logo is kept without its metadata.** A logo uploaded from a phone photo no longer keeps its EXIF (with the GPS position), XMP or text chunks, which anyone could read at its public address; the picture is unchanged. Logos saved before keep theirs until saved again.
- **A change the platform makes for every organisation is saved whole.** Changing the vendor, the sign-in page or the theme for every organisation writes the setting and each organisation's audit entry together, so a failure halfway leaves neither.
- **The new console's sign-in (preview) ignores an answer that comes after the person moved on.** A verification answer that arrives after **Cambia account** or another link is dropped, and switching between the app code and a recovery code clears the old error. A set-password link works where the browser refuses storage, and a new link pasted in the same tab starts clean.

## Per i clienti

### Novità

- **Una cornice facoltativa attorno alle console.** In **Impostazioni → Cornice della console** si possono aggiungere una fascia in alto con uno o due loghi, un'immagine di sfondo attorno alla console e un piè di pagina con un breve testo e un logo. Resta spenta finché non si spunta **Mostra la cornice** e non compare nella pagina di accesso. Sul telefono la fascia è la barra in alto, senza immagine. Le immagini vengono salvate senza i dati nascosti (per esempio la posizione GPS di una foto).

### Modifiche

- **Pagina di accesso più sobria.** Fondo uniforme e, accanto al modulo, la mascotte più piccola e ferma su un riquadro tenue con lo sfondo scelto, senza fumetto né sfumature (l'impostazione si chiama ora **Sfondo accanto al modulo**); la scritta sopra il titolo è testo semplice e sugli schermi molto larghi la pagina resta raccolta al centro. Loghi, testi e immagini scelti restano gli stessi.

### Correzioni

- **Il logo dell'organizzazione viene salvato senza i dati nascosti.** Una foto scattata col telefono non porta più con sé la posizione GPS e gli altri dati della fotocamera.
- **La voce del menu della pagina aperta è sempre leggibile.** Con il tema istituzionale e con alcuni colori dell'organizzazione il testo era poco contrastato; ora rispetta il contrasto minimo richiesto per l'accessibilità.
