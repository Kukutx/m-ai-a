### New

- **The first steps are true from the first sign-in.** Getting started has eight steps, read by the server from what the
  organization really has (`GET /v1/admin/setup`), the same in both consoles: also **Create your account**, **Link the
  privacy notice** and **Invite who answers**. An allowed website says what is left: paste the code into the pages.
- **What the installation makes to try the product is marked as an example** in the lists, and is left out of the steps,
  of what to check and of the counts; whatever somebody saves on one makes it the organization's. An owner deletes all of
  them in one go from the Overview (`DELETE /v1/admin/examples`), after reading what goes: when anything of that list
  changed meanwhile nothing is deleted, and what is in use stays. An existing installation has them recognized at its
  first start, only where nobody changed them.

### Changed

- **The example sites are added only on request.** `install.sh` and the seed command no longer add seven fictional
  organizations, in two languages, by themselves: start `install.sh` with `SEED_DEMO_GALLERY=true`, or add them later
  with `seed.js --demo-gallery`. Installations that have them keep them.

- **The end of Quick setup says one thing.** The assistant is created, and so many items are left before publishing, the
  ones below; it is ready only when nothing blocks. The readiness check of both consoles and the site's step of Getting
  started say it in the same words (`left` in `GET /v1/admin/setup`). While the site is being read, it says that the
  assistant answers only from the pages read so far.

### Fixes

- **An organization's first assistant from the public-services template sets its wording also on a new installation**,
  where the trial assistant counted as the first one.

## Per i clienti

### Novità

- **Primi passi conta solo ciò che è davvero fatto.** Il riquadro della Panoramica ha otto passaggi, compresi **Crea il tuo account**, **Collega l'informativa privacy** e **Invita chi risponde**, e per il sito già autorizzato ricorda di incollare il codice nelle pagine.
- **Gli esempi creati dall'installazione sono riconoscibili.** Negli elenchi hanno il contrassegno **Esempio** e non contano tra le cose fatte o da controllare. Se ne modifichi uno, diventa tuo. Il proprietario può eliminarli tutti insieme dalla Panoramica, dopo aver letto l'elenco.

### Modifiche

- **I siti di esempio si aggiungono solo su richiesta.** Una nuova installazione non crea più da sola le organizzazioni immaginarie; chi le ha già le conserva.
- **Alla fine della Configurazione rapida leggi una cosa sola:** l'assistente è creato e restano tot punti prima di pubblicare, elencati sotto. Le stesse parole sono nella **Verifica prima della pubblicazione** e in **Primi passi**; «pronto» compare solo quando non resta nulla di bloccante.
