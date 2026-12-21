### Before you upgrade

- **Migration 097 adds one column.** `console_users.notes_seen_version` and `admin_keys.notes_seen_version` (nullable) remember the last version whose notes for customers each person or admin key has read or closed. Going back to an older version keeps the columns and ignores them; nothing else changes.

### New

- **Help in the console.** A **Help** button at the foot of the classic console's menu (a question mark in the phone's top bar) opens a panel beside the page. Staff ask how to do something in the console; the answer comes from the user guide shipped with the version installed (`docs/guide`, now in the image as `GUIDE_DIR`), written by the organization's own model connection (Models; never the server's own models, through the new `ModelRegistry.ownConnections()` view) with the guide's parts it cites, numbered. Without a connection that answers, the panel shows the guide's parts that fit. Every role may use it; the question is not stored; its tokens count in Usage. API: `GET /v1/admin/help/search`, `POST /v1/admin/help/ask`.
- **What's new after an upgrade.** After an upgrade the console shows a notice with the version installed; **What's new** opens the version's notes for customers (from `docs/guide/it/novita.md`, which the release writes; what to do before upgrading left out). The notice shows once per person and version, on any device, and the notes stay in the account menu. Someone who skipped versions sees the notes of each one not seen yet. API: `GET /v1/admin/me/whats-new`, `POST /v1/admin/me/whats-new/seen`.

## Per i clienti

### Novità

- **Aiuto nella console.** Il pulsante **Aiuto**, in fondo al menu, apre accanto alla pagina un riquadro in cui chiedere come fare qualcosa nella console. La risposta viene dalla guida della versione installata e indica le parti della guida da cui è presa. La scrive il modello di IA collegato dalla tua organizzazione in **Modelli di IA**; senza un modello collegato vedi le parti della guida che corrispondono alla domanda.
- **Novità della versione.** Dopo un aggiornamento, un avviso in cima alle pagine indica la versione installata e apre queste note. Compare una sola volta per persona e per versione; le note restano nel menu del tuo account.
