### Before you upgrade

- **Every organization that exists before 1.0.55 is set to «Public administration».** Migration 104 adds `tenants.sector` (`general` or `public`) and sets it to `public` on every existing organization, so what its visitors and its team read stays word for word as before. A new organization starts as `general`. A rollback loses only the choice made afterwards in the console (older versions ignore the column).
- **The privacy review no longer blocks going live by default.** The readiness item where a person confirms the data-protection officer's review is a recommendation unless the installation sets `READINESS_PRIVACY_REVIEW=block`, which keeps it blocking as before. Who decides: the data-protection officer or a manager, per installation.

### Changes

- **Built-in texts in neutral words, the public-administration wording as a choice.** Settings → Organization → «Type of organization»: «Company or other organization» (`general`, the default of a new organization) or «Public administration» (`public`). It is in `GET/PATCH /v1/admin/settings` as `sector`, audited as a settings change. An assistant created from the public-services template sets it to `public`. With `general`:
  - the widget's links title is «Useful links» (not «Online services»), and a verified answer's mark reads «Verified by the team» in every language (Italian «Verificata dal team»); the public config carries `sector: "public"` only for a public administration, and a page that overrides `strings` sets `usefulLinks` and `verifiedTeam` for the others;
  - the handoff card's line is «Your request goes to a person on our team.», and the quotes-only «nothing found» text asks to contact the organization directly (not «the competent office»);
  - the model's rules on contacts and handoff speak of «the organization, or one of its offices or services»;
  - the ready-made quick replies are a general set (`POST /v1/admin/saved-replies/examples`; `GET` on the same path gives the organization's `sector` to the Inbox roles).
  With `public` every one of these texts is as in 1.0.54, byte for byte. Texts an organization wrote itself never change.
- **Examples follow the console's language.** The phone number examples in the console are Italian, Chinese or international by the console's language. On the Operator hours page, a browser that reports UTC starts a new schedule in the organization's own time zone (the zone most of its assistants answer in), Europe/Rome only as the last fallback.

## Per i clienti

### Novità

- **Testi predefiniti neutri, con la formulazione per la pubblica amministrazione come scelta.** In Impostazioni → Organizzazione si sceglie il «Tipo di organizzazione»: «Azienda o altra organizzazione» oppure «Pubblica amministrazione». Le organizzazioni già attive sono impostate su «Pubblica amministrazione» e non vedono alcuna differenza: i testi per i visitatori e per il team restano identici. Le nuove organizzazioni partono con testi neutri (per esempio «Link utili» invece di «Servizi online», «Verificata dal team» invece di «Verificata dalla redazione»). I testi scritti dall'organizzazione non cambiano mai.
- **La verifica privacy non blocca più la messa online, se non lo si sceglie.** La conferma della revisione del responsabile della protezione dei dati resta tra i controlli consigliati; chi gestisce l'installazione può renderla di nuovo bloccante.
