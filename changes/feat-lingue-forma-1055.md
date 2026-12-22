### New

- **Answer languages work.** A widget's answer languages (1.0.47) were stored but no answer used them. With **Only some languages**, the assistant now answers only in the widget's main language and the languages ticked. A question in another language gets its answer in the page's language when listed, otherwise in the main language. The first such answer in a conversation opens with one line in the visitor's language («Ich antworte nur auf Italienisch.»), once per conversation. The server's own texts follow the same language: failures, the handoff card, quotes-only answers, follow-up questions and the operator's reply drafts. Refusals, guardrail answers and quotes-only answers get no line. With **The visitor's language** (the default) the prompt is the same as before.
- **The official text's language under an answer.** With **Under answers in another language, name the language of the official text**, an answer that cites pages written in another language ends with «Official text in Italian: [1]» in the answer's language. This works with either answer-language choice.
- **Form of address in the classic console.** The assistant's style settings have **Form of address**: **Usual for each language**, **Formal (Lei, Sie, vous)** or **Informal (tu, du)**. It is saved as `style.address`, the field the API and the templates already use. It reaches the model's rule and the public config, and the take-over greeting. The server's Italian texts for visitors address nobody (1.0.55), so they fit either choice; a text a team wrote itself, in Lei or tu, is kept as written.
- **PDF page names in the visitor's language.** A citation of a PDF passage read «Page 4» in every language. It now reads «Pagina 4», «Seite 4», «第4页» and so on, in the answer's language. Stored passages keep their heading as it was.

### Fixes

- **Texts added to an answer address nobody** in German, French, Romanian, Spanish, Portuguese, Slovenian, Albanian, Arabic and Ukrainian: the article link after a law check, the refusal and the «nothing found» text, so an answer in the other form of address is not followed by a line in the usual one.
- **A quoted source keeps its own words.** The model is told to keep a source's wording inside quotation marks and put a translation after them, never its translation as the source's words.
- **The model does not read the server's lines back.** Earlier answers reach the model, and the operator's draft, without the language note and the «Official text in …» lines.
- **More translated placeholders are caught** in tool arguments: short and owned forms in German, French, Spanish, Portuguese and Chinese («[Telefon]», «[votre adresse e-mail]», «[correo]», «[您的电话号码]») and the names in the other languages of the chat.
- **A retention backlog is reported.** One hourly pass deletes at most 10,000 conversations past their retention period. When a pass stops at that limit, the server now logs a warning that the rest go in the next passes, so the delay is no longer silent.

## Per i clienti

### Novità

- **Le lingue delle risposte funzionano.** Un widget impostato su **Solo alcune lingue** risponde solo nella sua lingua principale e in quelle selezionate. A una domanda in un'altra lingua risponde nella lingua della pagina, se è tra quelle scelte, altrimenti nella lingua principale. La prima volta scrive nella lingua del visitatore in quali lingue risponde, per esempio «Rispondo solo in italiano.». Con **La lingua del visitatore** (la scelta predefinita) non cambia nulla.
- **«Testo ufficiale in …» sotto le risposte.** Su richiesta, sotto una risposta che cita pagine scritte in un'altra lingua compare una riga come «Testo ufficiale in italiano: [1]».
- **Forma di cortesia.** Nelle impostazioni dell'assistente si sceglie **Formale (Lei)**, **Informale (tu)** o la forma usuale di ogni lingua. Vale per le risposte dell'IA e per il saluto dell'operatore; i testi predefiniti per i visitatori sono impersonali e vanno bene con entrambe le scelte. Un testo scritto dal vostro team, con il «Lei» o con il «tu», resta com'è.
- **Pagine dei PDF nella lingua del visitatore.** Le citazioni di un PDF indicano «Pagina 4» invece di «Page 4».
