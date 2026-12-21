### Features

- **Answer languages work.** A widget's answer languages (1.0.47) were stored but no answer used them. With **Only some languages**, the assistant now answers only in the widget's main language and the languages ticked. A question in another language gets its answer in the page's language when listed, otherwise in the main language. The first such answer in a conversation opens with one line in the visitor's language («Ich antworte nur auf Italienisch.»), once per conversation. The server's own texts follow the same language: failures, the handoff card, quotes-only answers, follow-up questions and the operator's reply drafts. Refusals, guardrail answers and quotes-only answers get no line. With **The visitor's language** (the default) the prompt is the same as before.
- **The official text's language under an answer.** With **Under answers in another language, name the language of the official text**, an answer that cites pages written in another language ends with «Official text in Italian: [1]» in the answer's language. This works with either answer-language choice.
- **Form of address in the classic console.** The assistant's style settings have **Form of address**: **Usual for each language**, **Formal (Lei, Sie, vous)** or **Informal (tu, du)**. It is saved as `style.address`, the field the API and the templates already use. It reaches the model's rule and the public config. In Italian, the formal choice also turns the server's own texts to «Lei»: the refusal, failures, the pause notice, the handoff texts and card, the guardrail answers, the take-over greeting and the law link.
- **PDF page names in the visitor's language.** A citation of a PDF passage read «Page 4» in every language. It now reads «Pagina 4», «Seite 4», «第4页» and so on, in the answer's language. Stored passages keep their heading as it was.

### Fixes

- **A retention backlog is reported.** One hourly pass deletes at most 10,000 conversations past their retention period. When a pass stops at that limit, the server now logs a warning that the rest go in the next passes, so the delay is no longer silent.

## Per i clienti

### Novità

- **Le lingue delle risposte funzionano.** Un widget impostato su **Solo alcune lingue** risponde solo nella sua lingua principale e in quelle selezionate. A una domanda in un'altra lingua risponde nella lingua della pagina, se è tra quelle scelte, altrimenti nella lingua principale. La prima volta scrive nella lingua del visitatore in quali lingue risponde, per esempio «Rispondo solo in italiano.». Con **La lingua del visitatore** (la scelta predefinita) non cambia nulla.
- **«Testo ufficiale in …» sotto le risposte.** Su richiesta, sotto una risposta che cita pagine scritte in un'altra lingua compare una riga come «Testo ufficiale in italiano: [1]».
- **Forma di cortesia.** Nelle impostazioni dell'assistente si sceglie **Formale (Lei)**, **Informale (tu)** o la forma usuale di ogni lingua. Con «Lei», in italiano, anche i testi predefiniti si rivolgono al visitatore in forma di cortesia: il messaggio di rifiuto, gli errori e l'inoltro a un operatore.
- **Pagine dei PDF nella lingua del visitatore.** Le citazioni di un PDF indicano «Pagina 4» invece di «Page 4».
