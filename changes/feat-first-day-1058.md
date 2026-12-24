### New

- **The first steps are true from the first sign-in.** Getting started has eight steps, read by the server from what the
  organization really has (`GET /v1/admin/setup`), the same in both consoles: also **Create your account**, **Link the
  privacy notice** and **Invite who answers**. An allowed website says what is left: paste the code into the pages. They
  are shown to who can do them, one marked as the next, until every step is done or visitors write; what is left is then
  under **Needs attention**, also that nobody has an account of their own.
- **What the installation makes to try the product is marked as an example** in the lists, and is left out of the steps,
  of what to check and of the Overview's figures. It becomes the organization's as soon as somebody saves something on it,
  or visitors use it: questions on more than one day, or a conversation handed to a person; it stays so when those
  conversations are deleted. An owner tries it from the Overview, and deletes all the examples in one go there or, later, in Settings (`DELETE /v1/admin/examples`), after
  reading what goes: when anything of that list changed meanwhile nothing is deleted, and what is in use stays. On an
  existing installation only what is still as the installer wrote it, and no visitor can have used, is recognized, at its
  first start; in doubt an item stays the organization's.
- **The first assistant answers its own questions in Italian, English and Chinese,** in any order and also without an AI
  model: the pages it reads are in the installation's language (English for the other languages).

### Changed

- **The example sites are added only on request.** `install.sh` and the seed command no longer add seven fictional
  organizations, in two languages, by themselves: start `install.sh` with `SEED_DEMO_GALLERY=true`, or add them later
  with `seed.js --demo-gallery`. Installations that have them keep them.
- **How many items are left before publishing** is what the end of Quick setup says; the readiness check of both consoles
  and the site's step of Getting started say it in the same words (`left` in `GET /v1/admin/setup`).
- **The first screen of a new installation** proposes the language the console is read in, and leaves the organization's
  name to be written.

### Fixes

- **An organization's first assistant from the public-services template sets its wording also on a new installation**,
  where the trial assistant counted as the first one.
- **`install.sh` run again after a first setup that was refused** does that setup, instead of taking it as done.
- **The new console draws the Overview once,** when its figures and the first steps are both there, and reads the steps
  again when its tab is looked at again.

## Per i clienti

### Novità

- **Primi passi conta solo ciò che è davvero fatto.** Il riquadro della Panoramica ha otto passaggi, compresi **Crea il tuo account**, **Collega l'informativa privacy** e **Invita chi risponde**, e per il sito già autorizzato ricorda di incollare il codice nelle pagine. Lo vede chi può modificare la configurazione, finché i visitatori non scrivono; ciò che resta è in **Da controllare**.
- **Gli esempi creati dall'installazione sono riconoscibili.** Negli elenchi hanno il contrassegno **Esempio** e non contano tra le cose fatte, da controllare o nei numeri della Panoramica. Se ne modifichi uno, o i visitatori lo usano in giorni diversi, diventa tuo. Il proprietario può provarli dalla Panoramica ed eliminarli tutti insieme, lì o in **Impostazioni**, dopo aver letto l'elenco.
- **L'assistente di prova risponde subito in italiano** alle domande che propone, anche senza un modello di IA.

### Modifiche

- **I siti di esempio si aggiungono solo su richiesta.** Una nuova installazione non crea più da sola le organizzazioni immaginarie; chi le ha già le conserva.
- **Quanti punti restano prima di pubblicare** lo dice la fine della **Configurazione rapida**; la stessa frase è nella **Verifica prima della pubblicazione** e in **Primi passi**.
- **La prima schermata di una nuova installazione** propone la lingua in cui leggi la console e lascia a te il nome dell'organizzazione.
