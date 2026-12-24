### New

- **Help in both consoles is a conversation beside the page.** Three questions to start from, for the page open and what
  the person's role does there; then as many as they like, each going on from the ones before. It stays open while the
  person moves through the console: in a window from 601 px wide (720 in the new console) the page stands in the room left
  beside it, on a phone it covers the page. The conversation lives only in the open tab and is gone at sign-out; it is stored nowhere.
- **All the topics are one click away**: the titles of what the person's role can do, grouped as in the guide, before
  anything is asked and whenever an answer is not sure. From a topic, one press goes back to where it is in the list.
- **Help gives the steps first.** The guide has a new chapter, **How to**, with a sentence and two to four steps for each
  of 50 everyday tasks, in Italian and English. Help answers with them, with or without a model of the organisation's
  own, with a button to the page they are done on and the guide's chapter one click away.
- **The questions Help offers have the whole answer.** Where to start, what each role can do, what the numbers on
  **Overview** and **Insights** show and how to read a test's results have entries of their own, a line for each step,
  role or number. They come from the guide at once, without a model.
- **The steps stay in sight where they go on in a window.** A window opened from the page they are about has them under its
  title, above its form; on a phone, where Help was closed to go on, in one line that opens.
- **The steps use the names on the screen**: a source's types as the window offers them, a row's buttons with what their
  picture shows, the pages of hours and offices by the name they have in the organisation's own menu.
- **Troubleshooting has a part on notifications that do not arrive**, step by step, on Windows and Mac too.

### Changed

- **Help finds what people mean by the words they use, without a model too.** A question is compared with thousands of
  ways of asking, in Italian, English and Chinese (`apps/server/data/help`), for the tasks and the parts of the guide and
  for what is not about the console; the page open only settles a tie. The plainest questions are among
  them, such as how to create, edit, delete or see each thing of the console: one that may mean two things, «how do I
  change the logo», offers both, unless the page open says which. Inflected
  forms, typing mistakes, the name of a page alone and the names pages had before are understood.
- **The guide says how to edit an assistant and a website's chat**, and in the chapters on sources, channels, models, offices,
  test sets, API keys and actions which button of a row edits or deletes one.
- **Help explains what is on the screen by its name.** «What is History for?», «where is the Preview?»: a button, a field
  or a column the guide speaks of is answered by the parts that explain it.
- **Help says when it is not sure, and when the guide has no answer.** It shows up to three parts to choose from, or
  says it did not find it and offers questions to start again from and all the topics, with the support contact of
  Settings. Of a question surely not about the console, such as the due date of a tax, it says that here there is only
  how to use the console, and no model is asked. An answer of the model that rests on none of the guide's parts, or names
  a button that neither the guide nor the console has, is not shown.
- **Whoever does not know what to ask is shown where to start**: to «hello», «what do I do now?» or «I don't understand»
  Help offers the first steps and the questions of the page open.
- **Help says who can do what the person's role cannot**, with the page where that person can see how it is now: first who,
  when they ask how to do it; first where, when they only ask how it is. «Who can see the conversations?» has the roles.
  No model is asked for any of that.
- **On a phone the steps start from what is on the screen**: where the lists show a row by its name alone, they say to tap
  the name first.
- **The provider's staff can use Help in their own console**: it answers from the provider's guide.
- **The model also gets the titles of the other topics** and may name one instead of answering: the steps shown are then
  the guide's own. A title that is not in the list is thrown away.
- **What goes to the model is about two thirds of what it was**, so a written answer comes sooner and costs less.
- **`POST /v1/admin/help/ask`** takes `history` (up to three turns) and `pageId`, and returns `found`, `more`, `pages`,
  `other` and `starters`, with the reason `not_about` for a question surely not about the console and `no_question` when
  nothing is asked yet; `folded` says that the lists show a row by its name alone. **`GET /v1/admin/help/starters`**
  gives the questions to start from and the topics. The question is still in no address, log or audit entry.
- **Where Help folds the side menu to make room, «Expand the menu» is above «Help»**, so «Help» stays where it was pressed
  and a second press closes it. Folded by its own button the menu is as before.
- **The notice of what changed is shown only on the page the console opens on**, never to an account created on the
  version running, and without the points about pages the person's role does not open.
- **The texts on notifications say that the browser has to be running**, also with the console closed.

### Fixes

- **A question the guide only names in an example is not taken for one it answers.** «When is the waste tax due?» got a
  part of the guide that used it as an example.
- **The «?» beside a field answers on 24 × 24 px with a mouse too**, not only on its circle of 18; on a touch screen it
  has 44 × 44 since 1.0.56. The circle and the text beside it stay as they were.

## Per i clienti

### Novità

- **Aiuto: una conversazione accanto alla pagina.** Si apre dal menu, propone tre domande per la pagina in cui sei e
  risponde ad altre, una dopo l'altra, mentre continui a lavorare. Con **Tutti gli argomenti** scegli da un elenco. La
  conversazione resta solo nella scheda aperta e sparisce quando esci. Anche su un tablet la pagina resta tutta visibile
  accanto; sul telefono Aiuto occupa lo schermo.
- **Aiuto risponde con i passaggi da fare.** Prima una frase, poi due o quattro passaggi, con il pulsante che apre la
  pagina giusta e, per chi vuole saperne di più, il capitolo della guida. Gli stessi passaggi sono nel nuovo capitolo
  della guida **Come si fa**. Se continuano in una finestra, li ritrovi in cima alla finestra, sotto il titolo.
- **Aiuto spiega da dove cominciare**, che cosa può fare ogni ruolo e che cosa mostra ogni numero di **Panoramica** e
  **Analisi**, una riga per ciascuno.
- **Aiuto spiega ciò che vedi sullo schermo.** Scrivi per esempio «A cosa serve Cronologia?» o «Dove trovo l'Anteprima?»,
  con il nome di un pulsante o di un campo.
- **Guida: che cosa controllare se le notifiche non arrivano**, passo per passo, anche su Windows e Mac.

### Modifiche

- **Aiuto dice quando non è sicuro.** Se la domanda può voler dire più cose propone fino a tre argomenti; se non
  la trova nella guida lo dice, e indica da dove ripartire e il contatto di assistenza.
- **Nei passaggi trovi i nomi che vedi sullo schermo**, e per i pulsanti senza scritta che cosa mostra il disegno, per
  esempio **Modifica** (la matita).
- **Aiuto dice chi può fare ciò che il tuo ruolo non prevede**, e in quale pagina puoi vedere com'è adesso.
- **Se non sai che cosa chiedere, Aiuto ti dice da dove cominciare**: basta scrivere «ciao» o «che cosa devo fare adesso?».
- **Sul telefono i passaggi partono da ciò che vedi**: dove l'elenco mostra solo i nomi, dicono di toccare prima il nome.
- **L'avviso delle novità compare solo nella pagina iniziale**, e soltanto con ciò che riguarda le pagine che puoi aprire.

### Correzioni

- **Aiuto non risponde più a sproposito alle domande sui servizi dell'ente**, per esempio una scadenza: spiega come si
  usa la console e lo dice.
- **Il «?» accanto ai campi si preme più facilmente con il mouse**: basta avvicinarsi al cerchietto.
