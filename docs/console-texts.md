# Console texts: how both consoles speak

The console is used by people in any organization: a shop, a school, a town hall, an IT helpdesk. They read it to get
a job done, not to learn how the product works inside. This guide is for anyone who writes or changes a text in the
classic console (`apps/server/static/admin`) or the new one (`apps/console`). Italian is written first, then English
and Chinese; the English text is the key in both catalogs.

## Rules

Each rule has an example from the console, before and after.

1. **A label is a short noun, and needs no hint that says it again.**
   «Nome» + «Compare solo in questo elenco.» → «Nome», no hint.

2. **At most one hint, of one line at 1366 px (about 90 characters), only where people would otherwise get it wrong.**
   «Consigliati 90–180 giorni. Se vuoto, le conversazioni vengono conservate per sempre. L'eliminazione è definitiva.»
   → «Consigliati 90–180. Vuoto: per sempre.»

3. **How it works, exceptions, further examples and legal references go behind «?».**
   The model's «Contrassegno delle risposte generate» had three lines on the AI Act under it → no hint; «?» opens
   them.

4. **No internal names on the page**: event names, environment variables, header names, protocol versions, UTC,
   paths, identifiers. When an operator needs one, it goes under «Dettagli tecnici» (errors) or behind «?».
   «…invia il riepilogo ai webhook iscritti a insights.digest» → «Ogni settimana invia le domande principali ai
   webhook.»

5. **A page has no intro, or one line on what it is for, not how it works.**
   «Gli assistenti chiedono un modello tramite un alias (standard, fast…). Collega un modello cloud…» (three
   sentences) → «I modelli che scrivono le risposte. Se uno non risponde, subentra il successivo.»

6. **Formats show when the value is wrong, not in advance.** The field's error explains the format.
   «Lettere minuscole, cifre, - e _, con una lettera come primo carattere (fino a 32), ad esempio support.» →
   «Ad esempio support.»

7. **Say what «empty» means in two words.**
   «Se vuoto, le conversazioni vengono conservate per sempre.» → «Vuoto: per sempre.»

8. **One term per thing, from the glossary below, generic for any organization and any channel.**
   «Alias del modello: standard» → «Tipo di modello: Standard». «Tag di accesso: public, users» → «Chi può
   leggerla: Tutti / Chi ha effettuato l'accesso / Solo questi gruppi».

9. **The same pattern for the same job.** A list with a detail view. Create and edit in a dialog with × at the top,
   and «Annulla» and a primary «Salva» bottom-right. A destructive action asks once: the question is the title, the
   consequence one line.
   «Conferma l'operazione» / «Eliminare il widget "Sportello"?» → title «Eliminare il widget "Sportello"?»,
   buttons «Annulla» and «Elimina».

10. **Write for what the reader does next**: second person, present tense, plain words; times and dates in the
    reader's zone and format.
    «…fino alla mezzanotte UTC.» → «Il conteggio riparte ogni giorno alle 01:00.» (the hour of 00:00 UTC on the
    reader's clock, worked out for the day shown).

11. **An error says what happened and what to do**, one sentence each. The raw cause stays under «Dettagli tecnici».
    «chiedi a chi gestisce il server di impostare OUTBOUND_ALLOW_PRIVATE_NETWORKS=true» → «Chiedi a chi gestisce il
    server di consentire gli indirizzi della rete interna.» with the variable under «Dettagli tecnici».

12. **Counts use real plural forms**, never «widget(s)»: two texts through `plural()` (classic) or the catalog's
    plural mechanism (new console). «1 widget da completare», «3 widget da completare»; "1 widget to finish",
    "3 widgets to finish".

13. **Italian, English and Chinese say the same thing at about the same length.** Chinese sentences follow each other
    without a space.

14. **A value is typed in the unit people use**, and stored as the API needs it.
    «Timeout (ms): da 1.000 a 30.000» → «Tempo massimo (secondi): da 1 a 30» (kept in milliseconds).

15. **A switch says what it does and, where that is not obvious, where the data go: never whom to ask first.** At most
    one reminder: «Ricordati di scriverlo nell'informativa privacy.» What to write there has one place, the guide's
    [Che cosa scrivere nell'informativa](guide/it/privacy-e-dati.md#che-cosa-scrivere-nellinformativa). A fact is said
    in the normal tone, not as a warning.
    «Tratta i dati fuori dall'UE: verifica con il responsabile della protezione dei dati…» → «Tratta i dati fuori
    dall'UE. Ricordati di scriverlo nell'informativa privacy.» (`apps/server/test/consolePrivacyWords.test.ts` checks
    the catalogs of both consoles.)

## Glossary

| Italiano | English | 中文 | Meaning |
|---|---|---|---|
| assistente | assistant | 助手 | what answers, with its instructions and knowledge |
| widget | widget | 聊天组件 | the chat on a website |
| canale | channel | 渠道 | where people write to an assistant: a widget, Telegram, WhatsApp… |
| Messaggistica | Messaging | 消息服务 | the page of the channels on messaging services (Telegram, WhatsApp…), never of the websites |
| persona | person | 对方 | whoever writes to an assistant, on any channel |
| visitatore | visitor | 访客 | only where the text is about the website widget |
| operatore | operator | 工作人员（人工） | a person of the team who answers a request |
| utente | user | 用户 | a person who signs in to the console |
| Base di conoscenza, fonte, documento | Knowledge, source, document | 知识库、来源、文档 | what the assistant answers from |
| Solo citazioni | Quotes only | 仅引用 | answers quoted from the knowledge, without a model |
| tipo di modello: Standard, Veloce, Privato | model type: Standard, Fast, Private | 模型类型：标准、快速、私有 | which models an assistant uses (`standard`, `fast`, `private` in the API) |
| autorizzato ai dati riservati | approved for confidential data | 获准处理机密数据 | an outside model that may receive confidential data; Private uses only these and the models on your network |
| Tutti, Chi ha effettuato l'accesso, gruppi | Everyone, Anyone signed in, groups | 所有人、已登录的用户、群组 | who may read some knowledge (`public`, `users`, the groups' names in the API) |
| chiave API | API key | API 密钥 | |

Buttons: «Nuovo X» / «Nuova X» creates; «Aggiungi X» brings in something that exists elsewhere (a model, a source, an
MCP server); «Invita» adds a person; «Elimina» deletes a thing, «Rimuovi» takes away a person's access; «Salva»,
«Annulla», × closes.

## How, in code

- Classic console, `lib/ui.js`: `field(label, input, hint, more)`: `hint` is the one line, `more` the text behind
  «?»; with `more` the control is named by its label alone and reads `hint` as its description, and without a `hint`
  the «?» sits beside the label (the label points at the control, so a click on the name still goes to the field);
  `showHint(label, show)` hides a hint with its «?» where it does not apply.
  `helpLine(text, more, cls)` gives a line on a page or in a dialog with its «?»; `helpToggle` is the «?» alone, for
  a layout of its own. The editors in categories (`lib/sections.js`) still cut a hint that runs past one line,
  with «?» to read it, as a safety net: a hint written by these rules never needs it.
- Dialogs: `modal(title, form)` has the × (named Close) at the top; `formActions(primaryButton, { msg })` ends the form with
  «Annulla» and the primary button, bottom-right. `confirmAction(message, actionLabel, { details })` takes the
  message's question as the title and the rest as the line under it; with values, pass `ask(tx("template"), …values)`,
  so a value's own «?» or «. » (a page title, «Uff. Tributi») stays inside the title (`consoleAsk.test.ts` checks
  every caller). A secret shown once (`secretBox`) asks before its dialog closes, or the page is left, until it is
  copied; the question names what is lost. A new widget's identity secret asks nothing: nothing signs with it yet, and
  **Rotate secret** makes another.
- Words from values, `lib/words.js` (no page needed, tested in `consoleWords.test.ts`): `splitQuestion`,
  `utcMidnightClock` (when a daily count starts again, on the reader's clock), `msToSeconds` / `secondsToMs`,
  `accessChoice` / `accessTags` behind `accessChooser` (`lib/ui.js`; a new API key's tags, which always include
  everyone's knowledge, come from `keyAccessTags`), `groupsProblem` (no group, or `public` / `users`
  typed as a group), `askParts` behind `ask`. `typeName` gives a model type's name.
- New console: the same rules. `apps/console/DESIGN.md` covers its components; `apps/console/src/shell/form.tsx` is
  the form pattern, and its `HelpLine` is `helpLine`'s twin: a line outside a field (a dialog's description, a list's
  line) with its «?».
- Every changed text changes in every catalog that has it (`apps/server/static/admin/i18n/*.json`,
  `apps/console/src/i18n/it/*.json`) and where `docs/guide/` quotes it. `console-i18n.test.ts` and
  `apps/console/test/catalog.test.ts` fail on a missing or unused text.
