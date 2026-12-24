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
    "Non risultano informazioni sul parcheggio [1], ti consiglio di chiamare il numero 0555 0101.",
    "Mi dispiace, non conosco il calendario delle vacanze.",
    "Non ho l'elenco dei documenti richiesti.",
    "Non so dirle quanto costa il duplicato [1].",
    "Il costo del duplicato non è specificato [1].",
    // An apology that says it, and then whom to ask with a citation.
    "Mi dispiace, non ho trovato gli orari della piscina. Può contattare l'ufficio sport [1].",
    "Purtroppo le fonti non indicano il costo. L'ufficio risponde il lunedì [1].",
    "Mi dispiace, non ho trovato gli orari della piscina. Può chiamare lo 0555 0101 [1].",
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
    "Sorry, I couldn't find the opening hours. You can contact the sports office [1].",
  ],
  de: [
    "Die Quellen enthalten dazu keine Angaben [1].",
    "Leider habe ich keine Informationen zu den Öffnungszeiten gefunden [1].",
    "Leider habe ich keine Informationen zu den Öffnungszeiten gefunden. Das Sportamt hilft Ihnen weiter [1].",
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
    // An apology that says something lacks, and then what was asked with its citation.,
    "Mi dispiace, la pagina non lo indica chiaramente. La piscina apre alle 9 [1].",
    "Mi dispiace per la confusione: non ho trovato un servizio con quel nome. Il servizio più vicino è lo sportello casa, aperto 9-12 [1].",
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
    // An apology that says something lacks, and then what was asked with its citation.,
    "Sorry, the website doesn't say this clearly. The pool opens at 9 [1].",
    "Sorry, I could not find it earlier. The fee is 16 euros [1].",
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
    "Lo siento, antes no encontré el horario. La piscina abre a las 9 [1].",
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

/** The lack is the answer: no price since it is free, no deadline since it is always open, no booking since anybody walks in; in one sentence or two. */
const NOTHING_TO_NAME: Record<string, readonly string[]> = {
  it: [
    "La pagina non indica un termine: la richiesta si può fare in qualsiasi momento [1].",
    "Le fonti non riportano un prezzo perché l'ingresso alla mostra è libero [1].",
    "Nelle fonti non è indicata alcuna tariffa, dato che il prestito dei libri non costa nulla [2].",
    "Non ho trovato una scadenza: puoi iscriverti durante tutto l'anno scolastico [1].",
    "Il sito non parla di prenotazione, perché allo sportello si va senza appuntamento [1].",
    "La pagina non indica un'età minima: il servizio è aperto a tutti [1].",
    "Le fonti non menzionano un numero massimo di partecipanti, chiunque può assistere alla seduta [2].",
    "Le fonti non indicano un modulo: basta una telefonata allo 0555 0101 [1].",
    "Le fonti non riportano spese di spedizione, quindi la spedizione è gratis [1].",
    "Non risulta indicato un costo: la visita guidata è offerta dal museo [1].",
    "La pagina non riporta un termine per il rinnovo, poiché la tessera non scade [1].",
    "Le fonti non indicano un prezzo per la visita. L'ingresso è libero [1].",
    "La pagina non riporta una scadenza per la domanda. Si può presentare tutto l'anno [1].",
    "Non ho trovato un modulo per la segnalazione. Basta scrivere a urp@example.org [1].",
  ],
  en: [
    "The page doesn't list a closing date: you can apply whenever you like [1].",
    "The sources don't give a price, because admission is free [2].",
    "I couldn't find a booking form, since you can simply walk in [1].",
    "The sources do not mention an age limit, so anybody can join [1].",
    "The page does not give opening hours because the park never closes [1].",
    "The sources don't state an expiry date; the card is valid for life [1].",
    "The sources do not mention a fee. The service is free [1].",
    "I couldn't find a deadline. Applications are accepted all year round [1].",
  ],
  de: [
    "Die Quellen nennen keinen Preis, weil der Eintritt frei ist [1].",
    "Auf der Seite ist keine Frist angegeben: Sie können den Antrag das ganze Jahr über stellen [1].",
    "Ich habe kein Formular gefunden, da ein Anruf genügt [2].",
    "Die Quellen nennen keine Gebühr. Der Service ist kostenlos [1].",
  ],
  fr: [
    "Les sources n'indiquent pas de tarif, car l'entrée est gratuite [1].",
    "La page ne mentionne pas de date limite : la demande peut être faite à tout moment [1].",
    "Je n'ai pas trouvé de formulaire, puisqu'il suffit d'appeler le 0555 0101 [1].",
    "Les sources n'indiquent pas de date limite. Les inscriptions sont ouvertes toute l'année [1].",
  ],
  es: [
    "Las fuentes no indican ningún precio porque la entrada es gratuita [1].",
    "La página no menciona un plazo: puede solicitarlo en cualquier momento [1].",
    "No he encontrado un límite de edad, ya que el taller está abierto a todos [1].",
    "Las fuentes no mencionan una tasa. El servicio es gratuito [1].",
  ],
  pt: [
    "As fontes não indicam um preço, porque a entrada é gratuita [1].",
    "A página não refere um prazo: pode fazer o pedido em qualquer altura [1].",
    "Não encontrei um limite de idade, pois a atividade é aberta a todos [1].",
    "As fontes não indicam um prazo. As inscrições estão abertas todo o ano [1].",
  ],
  ro: [
    "Sursele nu indică un preț, deoarece intrarea este gratuită [1].",
    "Pagina nu menționează un termen: cererea se poate depune oricând [1].",
  ],
  sl: [
    "Viri ne navajajo cene, ker je vstop brezplačen [1].",
    "Stran ne navaja roka: vlogo lahko oddate kadar koli [1].",
  ],
  sq: [
    "Burimet nuk tregojnë një çmim, sepse hyrja është falas [1].",
    "Faqja nuk përmend një afat: kërkesa mund të bëhet në çdo kohë [1].",
  ],
  uk: [
    "У джерелах не вказано ціну, бо вхід безкоштовний [1].",
    "На сторінці не вказано термін: заяву можна подати будь-коли [1].",
  ],
  ar: [
    "لا تذكر المصادر أي سعر لأن الدخول مجاني [1].",
    "لا تذكر الصفحة موعدا نهائيا: يمكن تقديم الطلب في أي وقت [1].",
  ],
  ja: [
    "資料には料金の記載がありません。入場は無料です[1]。",
    "ページには締切が記載されておらず、申請はいつでもできます[1]。",
  ],
  zh: [
    "资料中没有写明费用，因为入场免费[1]。",
    "页面没有提到截止日期：您可以随时申请[1]。",
  ],
};

/** The same words about something else, or only for some: what was asked is still missing. */
const STILL_LACKING: Record<string, readonly string[]> = {
  it: [
    "Le fonti non indicano il costo per chi abita fuori dal comune; per i residenti il servizio è gratuito [1].",
    "La pagina non riporta gli orari estivi: in inverno lo sportello è sempre aperto al mattino [1].",
    "Non ho trovato la scadenza per i nuovi iscritti; i rinnovi si possono fare tutto l'anno [2].",
    "Le fonti non dicono quanto costa il duplicato; la prima tessera è gratuita [1].",
    "Le fonti non specificano se serve la prenotazione per i gruppi. I singoli visitatori entrano liberamente [1].",
    "La pagina non indica il prezzo della mensa. L'iscrizione è gratuita e si fa online [1].",
    "Non ho informazioni sulla durata del permesso; la domanda si presenta in qualsiasi momento [1].",
    "Le fonti non riportano l'importo della multa, ma puoi pagarla in qualsiasi momento online [2].",
    "Sul sito non è indicato quanti posti ci sono: il corso è aperto a tutti i residenti [1].",
    "Le fonti non spiegano come disdire l'abbonamento; dicono solo che è valido sempre, anche nei festivi [1].",
    "Non trovo il costo del parcheggio, che è gratuito solo per i disabili [1].",
    "Le fonti non indicano quali documenti portare: chiunque può chiedere informazioni allo 0555 0101 [1].",
    "La pagina non riporta la data di apertura delle iscrizioni; ricorda che l'iscrizione è gratuita [1].",
    "Le fonti non precisano il numero massimo di libri. Il prestito è gratuito e dura 30 giorni [1].",
    "Le fonti non indicano un costo, ma il servizio non è gratuito [1].",
    "Le fonti non indicano una scadenza; l'iscrizione è gratuita [1].",
    "Le fonti non indicano un costo: il servizio è gratuito solo per i residenti [1].",
    "Le fonti non dicono se la tua domanda va firmata [1].",
    "Non trovo come cambiare il tuo indirizzo; la pagina [1] spiega solo come registrarsi.",
  ],
  en: [
    "The sources don't say what it costs for non-residents; it is free for residents [1].",
    "I couldn't find the summer hours. You can write to the office at any time [1].",
    "The page does not say how to cancel; joining is free and open to everyone [1].",
    "The sources do not state the deadline for this year. Last year applications were open all year [2].",
    "I don't have information about parking for coaches; car parking is free after 6 pm [1].",
    "The sources don't say how long approval takes, but you can apply at any time online [1].",
    "The sources don't mention a fee; the service is free only for residents [1].",
    "The sources don't say whether your application must be signed [1].",
    "I don't have the opening hours of the pool; the page [1] only gives the prices.",
    "I don't know whether your children can use the pool; the page only gives the hours [1].",
  ],
  de: [
    "Die Quellen nennen den Preis für Auswärtige nicht; für Einwohner ist der Kurs kostenlos [1].",
    "Zur Bearbeitungsdauer habe ich nichts gefunden. Den Antrag können Sie jederzeit online stellen [1].",
    "Ich weiß nicht, ob Ihr Hund mitdarf; die Seite nennt nur die Öffnungszeiten [1].",
    "Die Quellen nennen keine Kosten; kostenlos ist der Kurs nur für Einwohner [1].",
  ],
  fr: [
    "Les sources n'indiquent pas le tarif pour les non-résidents ; l'accès est gratuit pour les habitants [1].",
    "La page ne précise pas la durée du traitement. Vous pouvez déposer la demande à tout moment [1].",
    "Je n'ai pas trouvé les horaires d'été, mais le parc est ouvert toute l'année [2].",
  ],
  es: [
    "Las fuentes no indican el precio para no residentes; para los vecinos es gratis [1].",
    "La página no dice cuánto tarda el trámite. La solicitud se puede presentar todo el año [1].",
    "No he encontrado los horarios de verano, pero la inscripción está siempre abierta en la web [1].",
  ],
  pt: [
    "As fontes não indicam o preço para não residentes; para os residentes é gratuito [1].",
    "A página não diz quanto tempo demora. O pedido pode ser feito durante todo o ano [1].",
    "Não encontrei o horário de verão, mas a inscrição está sempre aberta no site [2].",
  ],
  ro: [
    "Sursele nu indică prețul pentru nerezidenți; pentru locuitori serviciul este gratuit [1].",
    "Pagina nu precizează cât durează. Cererea se poate depune tot anul [1].",
  ],
  sl: [
    "Viri ne navajajo cene za nerezidente; za občane je storitev brezplačna [1].",
    "Stran ne pove, koliko časa traja postopek. Vlogo lahko oddate vse leto [1].",
  ],
  sq: [
    "Burimet nuk tregojnë çmimin për jorezidentët; për banorët shërbimi është falas [1].",
    "Faqja nuk tregon sa zgjat procedura. Kërkesa mund të bëhet gjatë gjithë vitit [1].",
  ],
  uk: [
    "У джерелах не вказано ціну для нерезидентів; для мешканців послуга безкоштовна [1].",
    "На сторінці не вказано, скільки триває розгляд. Заяву можна подати протягом усього року [1].",
  ],
  ar: [
    "لا تذكر المصادر السعر لغير المقيمين؛ الخدمة مجانية للسكان [1].",
    "لا تذكر الصفحة مدة المعالجة. يمكن تقديم الطلب طوال السنة [1].",
  ],
  ja: [
    "資料には市外の方の料金は記載されていません。市民は無料です[1]。",
  ],
  zh: [
    "资料中没有说明非本地居民的费用；本地居民免费[1]。",
    "页面没有说明办理需要多长时间。全年都可以申请[1]。",
  ],
};

/** The visitor's own case, or something to do for them: no page can hold it. */
const OWN_CASE: Record<string, readonly string[]> = {
  it: [
    "Non posso sapere se il tuo pagamento è arrivato: lo vedi nell'area personale [1].",
    "Non ho accesso alla tua prenotazione; puoi controllarla dal link nella mail di conferma [1].",
    "Non so a che punto è la tua domanda, ma puoi seguirla nel portale con lo SPID [1].",
    "Non sono in grado di dirti quando arriverà il tuo pacco: segui la spedizione dal tuo account [2].",
    "Mi dispiace, non posso annullare io l'appuntamento: puoi farlo dal link nel messaggio di conferma [1].",
    "Non posso prenotare per te. Usa il calendario online [1].",
    "Non ho la possibilità di prenotare per te: la prenotazione si fa online [1].",
  ],
  en: [
    "I can't see whether your application was accepted; you can check it in your account [1].",
    "I don't have access to your order, but you can track it from your profile [1].",
    "I'm not able to tell you when your parcel will arrive: the tracking page shows it [1].",
    "I don't know the status of your request. You can follow it in the portal [2].",
    "I don't have the ability to book for you; use the online calendar [1].",
  ],
  de: [
    "Ich kann nicht sehen, ob Ihr Antrag angenommen wurde; den Stand finden Sie im Kundenkonto [1].",
    "Ich weiß nicht, wo Ihr Paket ist. Sie können es in Ihrem Konto verfolgen [1].",
  ],
  fr: [
    "Je ne peux pas savoir si votre dossier a été accepté ; consultez votre espace personnel [1].",
    "Je n'ai pas accès à votre commande, mais vous pouvez la suivre dans votre compte [1].",
  ],
  es: [
    "No puedo saber si su solicitud ha sido aceptada; puede consultarlo en su área personal [1].",
    "No sé cuándo llegará su paquete. Puede seguirlo desde su cuenta [1].",
    "No tengo la posibilidad de reservar por usted; use el calendario en línea [1].",
  ],
  pt: [
    "Não consigo saber se o seu pedido foi aceite; pode consultar o estado na área pessoal [1].",
    "Não tenho acesso à sua encomenda, mas pode segui-la na sua conta [1].",
    "Não tenho a possibilidade de marcar por si; use o calendário [1].",
  ],
  ro: [
    "Nu știu dacă cererea dumneavoastră a fost aprobată; puteți verifica în contul dumneavoastră [1].",
    "Nu pot spune când ajunge comanda dvs., dar o puteți urmări în cont [1].",
  ],
  sl: [
    "Ne vem, ali je vaša vloga odobrena; stanje vidite v svojem računu [1].",
    "Nimam dostopa do vašega računa [1].",
  ],
  sq: [
    "Nuk e di nëse kërkesa juaj është pranuar; mund ta shihni në llogarinë tuaj [1].",
  ],
  uk: [
    "Я не знаю, чи вашу заяву прийнято; стан видно в особистому кабінеті [1].",
    "Я не маю доступу до вашого облікового запису [1].",
  ],
  ar: [
    "لا أعرف ما إذا كان طلبك قد قبل؛ يمكنك متابعته من حسابك [1].",
  ],
  ja: [
    "お客様の申請の状況はわかりかねます。マイページでご確認ください[1]。",
  ],
  zh: [
    "我不知道您的申请是否已通过，您可以在个人中心查看[1]。",
  ],
};

const each = (by: Record<string, readonly string[]>) => Object.entries(by).flatMap(([language, texts]) => texts.map((text) => ({ language, text })));

describe("an answer whose opening says that its sources lack what was asked", () => {
  it.each(each(LACKING))("is one in $language: $text", ({ language, text }) => expect(saysSourcesLack(text, language)).toBe(true));
  it.each(each(ANSWERING))("is not one in $language: $text", ({ language, text }) => expect(saysSourcesLack(text, language)).toBe(false));

  it.each(each(NOTHING_TO_NAME))("is not one when there is nothing to name, in $language: $text", ({ language, text }) => expect(saysSourcesLack(text, language)).toBe(false));
  it.each(each(STILL_LACKING))("is one when that is said of something else, in $language: $text", ({ language, text }) => expect(saysSourcesLack(text, language)).toBe(true));
  it.each(each(OWN_CASE))("is not one about the visitor's own case, in $language: $text", ({ language, text }) => expect(saysSourcesLack(text, language)).toBe(false));

  it("is read in the start of a sentence only, however long it is", () => {
    // What it costs must not grow with a sentence that never ends.
    const lack = "le fonti non indicano la data di apertura [1]";
    expect(saysSourcesLack(`${"poi ".repeat(20)}${lack}`, "it")).toBe(true);
    expect(saysSourcesLack(`${"poi ".repeat(200)}${lack}`, "it")).toBe(false);
    expect(saysSourcesLack(`Le fonti non indicano un costo. ${"Poi ".repeat(200)}il servizio è gratuito [1].`, "it")).toBe(true);
  });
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
