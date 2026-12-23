/**
 * An answer that opens by saying that its sources lack what was asked counts as a question without an answer, whatever
 * it cites beside that; one that gives what was asked and adds that a detail is missing, or whom to ask, does not.
 */
import { describe, expect, it } from "vitest";
import { saysSourcesLack } from "../src/insights/sourcesLack.js";
import { unansweredAnswer, type AnswerFacts } from "../src/insights/unanswered.js";
import { textLanguage } from "../src/i18n/messages.js";

/** Openings that say it, by language. */
const LACKING: Record<string, readonly string[]> = {
  it: [
    "Le fonti a mia disposizione non descrivono i passaggi per richiedere l'assistenza domiciliare (SAD). La pagina [1] indica a chi è rivolto il servizio.",
    "Mi dispiace.\nNon ho trovato informazioni su come presentare la domanda [1].",
    "## Richiesta di assistenza domiciliare (SAD)\n\nPurtroppo nelle informazioni disponibili non è indicato come presentare la domanda. Ecco cosa riporta la pagina [1]:",
    "Sul sito non è specificato il costo del servizio [1].",
    "Non ci sono informazioni sui tempi di rilascio [1], ma puoi chiedere all'ufficio.",
    "Mi dispiace, ma nelle fonti non trovo gli orari estivi dello sportello [1].",
    "La pagina [1] descrive il servizio, ma non indica il costo.",
    "Le fonti disponibili parlano dell'iscrizione [1], però non riportano la scadenza.",
    "Purtroppo il sito non riporta le scadenze del bando [2].",
    "Non dispongo di informazioni sul rimborso; la scheda [1] riguarda il pagamento.",
    "Buongiorno, le pagine consultate non specificano se serva la marca da bollo [1].",
    "Nei documenti disponibili non è precisato chi firma la delega [1].",
    "Il costo non è indicato nella pagina [1].",
    "Non ho trovato indicazioni precise sull'orario del sabato [1].",
    "Mancano informazioni sui parcheggi per residenti [1].",
    "Le informazioni disponibili non chiariscono se il servizio sia aperto anche ai non residenti [1].",
    "Nella pagina dedicata [1] non viene spiegato come disdire la prenotazione.",
    "Mi spiace, non ho trovato nelle fonti a mia disposizione l'importo della tariffa [1].",
    "**Costo del servizio**\nIl sito non indica il costo [1].",
    "Dalle fonti non risulta chi debba firmare [1].",
    "Il sito parla del bando [1], ma non riporta la data di chiusura.",
    "Riguardo ai tempi di rilascio, le fonti non danno indicazioni [1].",
    "Non ho informazioni specifiche sul rimborso [1].",
    "Il documento [1] non specifica il numero di copie.",
    "Non risultano informazioni sul parcheggio [1], ti consiglio di chiamare il numero 035 1234567.",
    "Mi dispiace, non conosco il calendario delle vacanze.",
    "Non ho l'elenco dei documenti richiesti.",
    "Non so dirle quanto costa il duplicato [1].",
    "Il costo del duplicato non è specificato [1].",
  ],
  en: [
    "I couldn't find the opening hours of the registry office in the sources. The page [1] gives its address.",
    "The sources don't say when the results come out [1].",
    "There is no information about the fee in the pages I have [1].",
    "The page [1] describes the service but does not mention the cost.",
    "Sorry, I don't have information about that.",
    "The fee isn't specified in the available sources [1].",
    "The available pages don't cover how to cancel a booking [1].",
    "I'm sorry, but the sources I have do not include the summer hours [1].",
    "The website describes the scheme [1], but it doesn't say how to apply.",
    "I was not able to find a deadline in the sources [1].",
    "I don't have the restart date.",
    "I don't know how much it costs [1].",
  ],
  de: [
    "Die Quellen enthalten dazu keine Angaben [1].",
    "Leider habe ich keine Informationen zu den Öffnungszeiten gefunden [1].",
    "In den verfügbaren Quellen wird nicht angegeben, was der Antrag kostet [1].",
    "Die Seite [1] beschreibt den Dienst, nennt aber keine Kosten.",
    "Es gibt keine Angaben zur Frist [1].",
    "Leider enthalten die verfügbaren Quellen keine Informationen zur Gebühr [1].",
    "Zu den Kosten macht die Seite [1] keine Angaben.",
    "Ich konnte in den Quellen nichts zur Kündigung finden [1].",
    "Den Termin kenne ich leider nicht.",
  ],
  fr: [
    "Les sources ne précisent pas les horaires d'ouverture [1].",
    "Je n'ai pas trouvé d'informations sur le tarif [1].",
    "La page [1] décrit le service, mais n'indique pas le coût.",
    "Le tarif n'est pas précisé dans les sources [1].",
    "Il n'y a pas d'information sur les délais [1].",
    "Les pages disponibles n'indiquent pas comment annuler [1].",
    "Désolé, je ne trouve pas cette information dans les sources [1].",
    "Aucune information sur le tarif n'est disponible dans les sources [1].",
    "Je ne connais pas le tarif de location.",
  ],
  es: [
    "No he encontrado información sobre el horario [1].",
    "Las fuentes no indican el plazo [1].",
    "La página [1] describe el servicio, pero no menciona el precio.",
    "No hay información sobre las tasas en las fuentes [1].",
    "Lo siento, las fuentes disponibles no especifican el coste [1].",
    "En las fuentes no se indica cómo anular la cita [1].",
    "No tengo el precio del abono [1].",
  ],
  pt: [
    "Não encontrei informações sobre o horário [1].",
    "As fontes não indicam o prazo [1].",
    "A página [1] descreve o serviço, mas não menciona o custo.",
    "Não há informações sobre as taxas [1].",
    "Lamento, mas as fontes disponíveis não especificam o custo [1].",
    "Nas fontes não está indicado como cancelar [1].",
    "Não tenho a data de abertura.",
  ],
  ro: [
    "Nu am găsit informații despre program [1].",
    "Sursele nu precizează termenul [1].",
    "Pagina [1] descrie serviciul, dar nu menționează costul.",
    "Din păcate, sursele disponibile nu menționează costul [1].",
    "Nu cunosc stocul pe mărimi.",
  ],
  sl: [
    "Nisem našel informacij o urniku [1].",
    "Viri ne navajajo roka [1].",
    "Stran [1] opisuje storitev, vendar ne omenja cene.",
    "Žal v virih ni podatka o ceni [1].",
    "Cene dovolilnice ne poznam.",
  ],
  sq: [
    "Nuk gjeta informacion për orarin [1].",
    "Burimet nuk përmendin afatin [1].",
    "Faqja [1] përshkruan shërbimin, por nuk tregon koston.",
    "Më vjen keq, në burimet e disponueshme nuk përmendet kostoja [1].",
  ],
  uk: [
    "Я не знайшов інформації про графік [1].",
    "Джерела не вказують термін [1].",
    "На сторінці [1] не вказано вартість.",
    "На жаль, у джерелах немає інформації про вартість [1].",
    "Переліку документів я не маю.",
  ],
  ar: [
    "لم أجد معلومات عن مواعيد العمل [1].",
    "لا تذكر المصادر الموعد النهائي [1].",
    "لا توجد معلومات عن الرسوم [1].",
    "عذرًا، لا تتضمن المصادر المتاحة معلومات عن التكلفة [1].",
    "ليس لدي موعد بدء التسجيل.",
  ],
  ja: [
    "参照できる情報には記載がありません。",
    "申し訳ありませんが、受付時間に関する情報は見つかりませんでした[1]。",
    "ページ[1]には料金が記載されていません。",
    "申し訳ございませんが、資料[1]には費用についての記載がありません。",
  ],
  zh: [
    "资料中没有提到办理时间[1]。请联系办公室。",
    "抱歉，我没有找到关于费用的信息[1]。",
    "现有资料未说明截止日期[1]。",
    "很抱歉，页面[1]没有说明费用。",
  ],
};

/** Answers, partial answers and questions back, by language. */
const ANSWERING: Record<string, readonly string[]> = {
  it: [
    "La scheda elettorale non riporta la foto dell'elettore [1].",
    "Il codice non è indicato sulla bolletta vecchia, solo su quella nuova [1].",
    "Le informazioni inviate non contengono dati sanitari [1].",
    "Non ho bisogno del tuo codice fiscale: basta il numero di pratica [1].",
    "Le pagine web del vecchio sito non sono più attive dal 1° gennaio [1].",
    "Il sito non risponde dalle 22 alle 6 per manutenzione [1].",
    "Non sono indicate date fisse: puoi presentarti quando vuoi [1].",
    "Il modulo non è precisato dalla legge: va bene una richiesta in carta semplice [1].",
    "Non esiste un termine: la domanda si presenta in qualsiasi momento [1].",
    "Il documento non riporta l'indirizzo, quindi serve una dichiarazione [1].",
    "Non posso dirti la password, ma puoi reimpostarla dal portale [1].",
    "L'estratto conto non elenca i singoli giorni [1].",
    "Il passaggio di proprietà non include il bollo [1].",
    "Sulla tessera l'indirizzo non è riportato [1].",
    "Il costo è di 16 euro [1]. Non ho trovato gli orari dell'ufficio.",
    "Costa 16 euro [1].\nNon ho trovato gli orari.",
    "Sì, serve la prenotazione online. Non ho trovato gli orari dello sportello.",
    "Ecco cosa ho trovato nelle fonti disponibili:\n\n**Servizio** [1]\n\nIl servizio non è presente nelle pagine del sito per i non residenti.",
    "Non è necessario prenotare: basta presentarsi allo sportello [1].",
    "Non so se ti riferisci alla carta d'identità elettronica o a quella cartacea: puoi specificare?",
    "I documenti da presentare non includono il certificato di residenza [1].",
    "Sul sito non ci sono moduli da scaricare: la domanda si fa allo sportello [1].",
    "Il modulo non è disponibile online: va ritirato all'ufficio [1].",
    "Grazie a te! Buona giornata.",
    "Le fonti non indicano limiti di età: può fare domanda chiunque risieda [1].",
    "L'ufficio apre alle 9 [1]; per altri casi chiedi all'ufficio.",
    "Se hai perso il documento e non ricordi il numero, porta la denuncia [1].",
    "Il pagamento non è rimborsabile [1].",
    "No, il servizio non è attivo il sabato [1].",
    "La domanda si presenta online [1], ma la pagina non indica i tempi di risposta.",
    "Non ho trovato l'orario estivo, ma lo sportello apre dalle 9 alle 12 [1].",
    "Se la pagina non risponde, riprova più tardi [1].",
    "Le informazioni sul conto non vengono comunicate al telefono [1].",
    "La pagina [1] indica che il costo è di 16 euro, ma non riporta i tempi di rilascio.",
    "Non ci sono costi: il servizio è gratuito [1].",
    "Le informazioni inviate non sono modificabili dopo l'invio [1].",
    "Il bando non è ancora aperto [1].",
    "Non trovi il codice? È stampato sul retro della tessera [1].",
    "Il documento non indica la residenza dal 2015: serve un certificato a parte [1].",
    "Per iscriversi non serve alcun documento [1].",
    "Le pagine del passaporto non devono essere danneggiate [1].",
    "Se il sito non mostra il pagamento, invia la ricevuta [1].",
    "Non sono previste agevolazioni per i non residenti [1].",
    "La domanda non contiene marca da bollo: si paga online [1].",
    "Puoi farlo online. Il sito non indica i tempi [1].",
    "Il certificato non è disponibile allo sportello: si scarica dal portale [1].",
    "Lo sportello è chiuso il sabato [1], e non ho trovato aperture straordinarie.",
  ],
  en: [
    "The information you send does not include your name [1].",
    "The site does not provide paper forms any more; use the online one [1].",
    "The text message does not contain a link [1].",
    "Your address is not stated on the new card [1].",
    "There are no details to fill in: just sign [1].",
    "The page doesn't list prices because the service is free [1].",
    "You don't need an appointment [1]. I couldn't find the fee.",
    "That's all you need: the form and an ID [1].",
    "The documents you need don't include a photo [1].",
    "If you can't find your receipt, bring your ID [1].",
    "I don't know which permit you mean: resident or visitor?",
    "If the page doesn't load, try again later [1].",
    "There is no fee [1].",
    "The form is not available online; collect it at the desk [1].",
    "The office does not provide photocopies [1].",
    "No, you can't apply by e-mail [1].",
  ],
  de: [
    "Auf dem neuen Ausweis ist die Adresse nicht angegeben [1].",
    "Wir geben keine Informationen über Dritte weiter [1].",
    "Die Seite enthält keine Werbung [1].",
    "Sie brauchen keinen Termin [1].",
    "Der Antrag kostet nichts [1].",
    "Wenn die Seite nicht lädt, versuchen Sie es später [1].",
    "Es gibt keine Gebühr [1].",
    "Das Formular ist nicht online verfügbar [1].",
  ],
  fr: [
    "Aucune information personnelle n'est transmise [1].",
    "Le numéro n'est pas indiqué sur la carte [1].",
    "Aucune indication de motif n'est demandée [1].",
    "L'extrait de naissance n'indique pas la profession [1].",
    "Vous n'avez pas besoin de rendez-vous [1].",
    "Le service n'est pas payant [1].",
    "Il n'y a pas de frais [1].",
    "Le formulaire n'est pas disponible en ligne [1].",
  ],
  es: [
    "No precisa cita previa [1].",
    "No se precisa ningún documento [1].",
    "La dirección no se indica en el carné nuevo [1].",
    "No está especificado en la tarjeta: se consulta en línea [1].",
    "No necesita cita previa [1].",
    "El trámite no tiene coste [1].",
    "No hay que pagar nada [1].",
    "El formulario no está disponible en línea [1].",
  ],
  pt: [
    "Não precisa de marcação [1].",
    "O número não é indicado no cartão [1].",
    "As passagens não incluem bagagem [1].",
    "Não é preciso agendar [1].",
    "Não há custos [1].",
    "O formulário não está disponível online [1].",
  ],
  ro: [
    "Adresa nu este menționată pe card [1].",
    "Nu sunt necesare detalii suplimentare [1].",
    "Nu este nevoie de programare [1].",
    "Nu există taxe [1].",
  ],
  sl: [
    "Naslov ni naveden na kartici [1].",
    "Ne potrebujete podatkov o prihodkih [1].",
    "Termina ni treba rezervirati [1].",
    "Ni stroškov [1].",
  ],
  sq: [
    "Adresa nuk është shënuar në kartë [1].",
    "Nuk nevojitet takim [1].",
    "Nuk ka tarifë [1].",
  ],
  uk: [
    "Адресу не вказано на картці [1].",
    "Немає потреби подавати інформацію про доходи [1].",
    "Запис не потрібен [1].",
    "Немає жодної плати [1].",
  ],
  ar: [
    "العنوان غير مذكور على البطاقة [1].",
    "لا توجد لديك التزامات أخرى [1].",
    "لا يلزم حجز موعد [1].",
    "لا توجد رسوم [1].",
  ],
  ja: [
    "カードに住所は記載されていません[1]。",
    "記載がなくても申請できます[1]。",
    "予約は必要ありません[1]。",
    "手数料はありません[1]。",
  ],
  zh: [
    "新卡上没有写地址[1]。",
    "不需要提供收入信息[1]。",
    "您没有提供资料也可以申请[1]。",
    "需要预约[1]。我没有找到办理时间。",
    "不需要预约[1]。",
    "没有费用[1]。",
    "网上没有提供表格，请到窗口领取[1]。",
  ],
};

const each = (by: Record<string, readonly string[]>) => Object.entries(by).flatMap(([language, texts]) => texts.map((text) => ({ language, text })));

describe("an answer whose opening says that its sources lack what was asked", () => {
  it.each(each(LACKING))("is one in $language: $text", ({ language, text }) => expect(saysSourcesLack(text, language)).toBe(true));
  it.each(each(ANSWERING))("is not one in $language: $text", ({ language, text }) => expect(saysSourcesLack(text, language)).toBe(false));

  it("is read after a title, a greeting, an apology and the question said again, and nowhere else", () => {
    expect(saysSourcesLack("**Orari**\nBuongiorno! Mi dispiace per il disagio.\nNon ho trovato gli orari [1].", "it")).toBe(true);
    expect(saysSourcesLack("Il costo? Le fonti non lo indicano [1].", "it")).toBe(true);
    expect(saysSourcesLack("Lo sportello è al primo piano [1]. Le fonti non indicano gli orari.", "it")).toBe(false);
  });
  it("is not a question back, whatever it does not know", () => {
    for (const [language, text] of [["it", "Non so quale ufficio intendi."], ["en", "I don't know which permit you mean."], ["it", "Non ho trovato la pratica: quale numero hai?"]] as const)
      expect(saysSourcesLack(text, language), text).toBe(false);
  });
  it("is not a yes or a no", () => {
    expect(saysSourcesLack("No, le fonti non indicano alcun costo [1].", "it")).toBe(false);
    expect(saysSourcesLack("Sì: la pagina non indica scadenze [1].", "it")).toBe(false);
  });
  it("is not a condition, nor words quoted from a screen", () => {
    expect(saysSourcesLack("Se il sito non riporta il pagamento, invia la ricevuta [1].", "it")).toBe(false);
    expect(saysSourcesLack("Il messaggio «Non ho trovato la pagina» indica un indirizzo sbagliato [1].", "it")).toBe(false);
  });
  it("is not what comes after a fact: one with its citation, a figure, or a «but»", () => {
    expect(saysSourcesLack("Serve la carta d'identità [1] e le fonti non indicano altro.", "it")).toBe(false);
    expect(saysSourcesLack("Costa 16 euro e la pagina non indica altre spese [1].", "it")).toBe(false);
    expect(saysSourcesLack("Si può pagare online, ma non è specificato il costo [1].", "it")).toBe(false);
    expect(saysSourcesLack("L'iscrizione si fa allo sportello, ma le fonti non indicano il costo [1].", "it")).toBe(false);
    expect(saysSourcesLack("Residents can apply at the front desk, but the page does not mention the cost [1].", "en")).toBe(false);
    // A year and a phone number are not the figure asked for.
    expect(saysSourcesLack("Per il 2026 le fonti non indicano la scadenza [1].", "it")).toBe(true);
  });
  it("is not a lack of limits, which says that anybody may", () => {
    expect(saysSourcesLack("Le fonti non indicano limiti di età [1].", "it")).toBe(false);
    expect(saysSourcesLack("The sources do not mention any age restriction [1].", "en")).toBe(false);
  });
  it("is not one that goes on to give a figure with its citation, a phone number aside", () => {
    expect(saysSourcesLack("Non ho trovato l'orario estivo, ma lo sportello apre alle 9 [1].", "it")).toBe(false);
    expect(saysSourcesLack("Non ho trovato l'orario estivo, ma puoi chiamare il numero 0555 123456 [1].", "it")).toBe(true);
    expect(saysSourcesLack("Non ho trovato una pagina dedicata, ma sì, si può fare online [1].", "it")).toBe(false);
    // «por» is «but» in Albanian only.
    expect(saysSourcesLack("Las fuentes no indican el precio por alumno del curso de 20 horas [1].", "es")).toBe(true);
  });
  it("is never one in a language the rule does not read", () => expect(saysSourcesLack("The sources do not say it.", "xx")).toBe(false));
});

describe("questions without an answer, by the answer's opening", () => {
  const lacking = "Le fonti non descrivono come presentare la domanda. La pagina [1] dice a chi è rivolto il servizio.";
  const facts = (f: Partial<AnswerFacts> = {}, answer: AnswerFacts["answer"] = { text: lacking, citations: [{}] }): AnswerFacts => ({
    passages: 4, cited: 1, guardrail: false, refused: false, grounded: true, searched: false, otherMaterial: false, answer, ...f,
  });

  it("counts one that cites a page, or nothing without searching again, also when general knowledge is allowed", () => {
    expect(unansweredAnswer(facts())).toBe(true);
    expect(unansweredAnswer(facts({ cited: 0 }, { text: lacking, citations: [] }))).toBe(true);
    expect(unansweredAnswer(facts({ grounded: false }))).toBe(true);
  });
  it("does not count an answer, a refusal, a guardrail, a thank-you, or one with a tool or a file to draw on", () => {
    expect(unansweredAnswer(facts({}, { text: "Il servizio costa 16 euro [1]. Non ho trovato gli orari.", citations: [{}] }))).toBe(false);
    for (const f of [{ refused: true }, { guardrail: true }, { courtesy: true }, { otherMaterial: true }]) expect(unansweredAnswer(facts(f)), JSON.stringify(f)).toBe(false);
  });
  it("does not count one that gives it from an official website or from the team's own answer", () => {
    const text = "Questa informazione non è presente nel sito: l'ho presa da example.org. Serve la fototessera [2].";
    expect(unansweredAnswer(facts({}, { text, citations: [{}] }))).toBe(true);
    expect(unansweredAnswer(facts({}, { text, citations: [{}, { official: "example.org" }] }))).toBe(false);
    expect(unansweredAnswer(facts({}, { text, citations: [{ verified: true }] }))).toBe(false);
  });
  it("counts a cited answer as answered without the model's words (quotes only)", () => {
    expect(unansweredAnswer({ ...facts(), answer: undefined })).toBe(false);
  });
  it("reads it in the answer's own language, else in the one it was asked to answer in", () => {
    expect(textLanguage(lacking)).toBe("it");
    expect(unansweredAnswer(facts({}, { text: lacking, citations: [{}], language: "en" }))).toBe(true);
    expect(unansweredAnswer(facts({}, { text: "Datuma nimam.", citations: [{}], language: "sl" }))).toBe(true);
  });
});
