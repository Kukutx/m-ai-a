### Changed

- **The default colour is M-AI-A's teal, not blue.** What has no colour of its own now shows `#0b7f86`, the accent of
  the console's M-AI-A theme, where it showed the blue `#2563eb`: a new widget, the first widget a new installation
  makes, the demo page and the tab icon of both consoles. White on it reads at 4.78:1, and links take a shade of it that
  reads at 4.5:1 or more, light and dark.
  - **Widgets you already have keep their colour, the blue too.** A widget made in the console or through the API has
    always been saved with its colour, so the blue of a widget made before stays as it is, on the site and in the
    editor. To give it the teal, set **Accent color** to `#0b7f86` in the widget's editor.
  - **It changes by itself only for a theme with no colour in it**: one written straight into the database, or one sent
    to `POST` or `PATCH /v1/admin/widgets` without `accentColor` (a `PATCH` replaces the whole theme). To keep the blue
    there, send `"accentColor": "#2563eb"`, or put `data-accent-color="#2563eb"` on the page's script tag.
  - The `institutional` preset, the console's Institutional theme and the example companies of the demo gallery keep
    their own colours.

## Per i clienti

### Modifiche

- **Il colore predefinito è il verde acqua di M-AI-A, non più il blu.** Un widget nuovo, la pagina di prova e l'icona
  della console nella scheda del browser hanno ora il colore di M-AI-A (`#0b7f86`), leggibile con il tema chiaro e con
  quello scuro.
  - **I widget che hai già restano del loro colore, anche se è il blu**: il colore è salvato in ogni widget da quando è
    stato creato, e l'aggiornamento non lo cambia. Per passare al verde acqua, apri il widget e imposta **Colore
    principale** su `#0b7f86`.
  - **Se preferisci il blu in un widget nuovo**, imposta **Colore principale** su `#2563eb`. Se crei o modifichi i widget
    con le API, indica sempre `accentColor`: un tema inviato senza colore prende il verde acqua.
