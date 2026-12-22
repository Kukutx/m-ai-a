import { describe, expect, it } from "vitest";
import { runCase, type FollowUpCase, type Lang } from "./followUpCorpus.test.js";

// Held-in follow-ups from the sixth independent review: an earlier service's page that only mentions the other thing,
// a common word at the head of another page's title, a condition («sin cita previa»), an earlier question in other words
// than the titles, and a rewrite whose own search finds a page that only mentions its subject. Never another service.
type D = FollowUpCase["own"][number];
const page = (name: string, service: string, title: string, content: string): D =>
  ({ index: 0, chunkId: `x:${name}`, documentId: `x:${name}`, url: null, service, title, heading: null, content }) as D;
const C = (id: string, lang: Lang, history: string[], question: string, own: D[], also: D[], prev: D[] | undefined, service: string, want: string[], extra: Partial<FollowUpCase> = {}): FollowUpCase =>
  ({ id, from: "RV6", lang, history, question, own, also, ...(prev ? { prev } : {}), service, want, ...extra }) as FollowUpCase;

// P: the earlier service's page mentions the other thing (common: "valid instead of a passport"); the other thing has its own page.
const cieIt = page("cieIt", "card", "Carta d'identità elettronica", "La carta d'identità elettronica costa 22,21 euro. Nei paesi UE vale per l'espatrio al posto del passaporto.");
const passIt = page("passIt", "passport", "Passaporto: come si richiede", "Il passaporto si richiede in Questura con la marca da bollo da 73,50 euro e il versamento di 42,50 euro.");
const cieEn = page("cieEn", "card", "Electronic identity card", "The electronic identity card costs 22.21 euros. In EU countries it is valid for travel instead of a passport. You need an appointment at the registry office.");
const passEn = page("passEn", "passport", "Passport: how to apply", "You apply for a passport at the police headquarters, with a 73.50 euro revenue stamp and a 42.50 euro payment.");
const cieDe = page("cieDe", "card", "Elektronischer Personalausweis", "Der elektronische Personalausweis kostet 22,21 Euro. In der EU ersetzt er den Reisepass.");
const passDe = page("passDe", "passport", "Reisepass: Antrag", "Den Reisepass beantragen Sie bei der Polizei, mit einer Stempelmarke zu 73,50 Euro und einer Zahlung von 42,50 Euro.");
const cieEs = page("cieEs", "card", "Documento de identidad electrónico", "El documento de identidad electrónico cuesta 22,21 euros. En la UE sirve para viajar en lugar del pasaporte.");
const passEs = page("passEs", "passport", "Pasaporte: cómo se solicita", "El pasaporte se solicita en la comisaría, con un timbre de 73,50 euros y un pago de 42,50 euros.");
const cieFr = page("cieFr", "card", "Carte d'identité électronique", "La carte d'identité électronique coûte 22,21 euros. Dans l'UE, elle remplace le passeport pour voyager.");
const passFr = page("passFr", "passport", "Passeport : comment le demander", "Le passeport se demande au commissariat, avec un timbre fiscal de 73,50 euros et un paiement de 42,50 euros.");
const ciePlainIt = page("ciePlainIt", "card", "Carta d'identità elettronica", "La carta d'identità elettronica costa 22,21 euro e si paga allo sportello.");

// Q: English "to", "by" now open a noun phrase, so a verb after them is a named thing.
const booksEn = page("booksEn", "library", "Books", "The library lends books for 30 days; renew them online.");
const cieRenewEn = page("cieRenewEn", "card", "Electronic identity card", "The electronic identity card is valid for ten years. A new one can be requested 180 days before it expires, by appointment.");

// H: a generic noun at the head of another service's title ("Contributi: ...", "Certificati (anagrafe)").
const canteenIt = page("canteenIt", "canteen", "Iscrizione alla mensa scolastica", "L'iscrizione alla mensa scolastica si fa online entro il 30 giugno. La tariffa dipende dall'ISEE.");
const contribIt = page("contribIt", "summer", "Contributi: centri ricreativi estivi", "Contributo fino a 300 euro per i centri ricreativi estivi, domanda entro maggio.");
const certIt = page("certIt", "registry", "Certificati (anagrafe)", "I certificati anagrafici si chiedono allo sportello o online con SPID. Costano 16 euro di bollo.");
const canteenEn = page("canteenEn", "canteen", "School meals enrolment", "Enrol your child for school meals online by 30 June. The fee depends on the ISEE.");
const refundEn = page("refundEn", "tax", "Refunds - Tax office", "Ask for a refund of local taxes paid twice or in excess within five years.");
const canteenDe = page("canteenDe", "canteen", "Anmeldung zum Schulessen", "Die Anmeldung zum Schulessen erfolgt online bis 30. Juni. Der Beitrag hängt vom ISEE ab.");
const refundDe = page("refundDe", "tax", "Erstattung – Steueramt", "Eine Erstattung doppelt gezahlter Gemeindesteuern beantragen Sie innerhalb von fünf Jahren.");
const canteenFr = page("canteenFr", "canteen", "Inscription à la cantine scolaire", "L'inscription à la cantine scolaire se fait en ligne avant le 30 juin. Le tarif dépend de l'ISEE.");
const refundFr = page("refundFr", "tax", "Remboursements : impôts locaux", "Demandez le remboursement d'impôts locaux payés deux fois dans les cinq ans.");
const canteenEs = page("canteenEs", "canteen", "Inscripción al comedor escolar", "La inscripción al comedor escolar se hace en línea antes del 30 de junio. La tarifa depende del ISEE.");
const citaEs = page("citaEs", "booking", "Cita previa", "Reserve cita previa para el registro civil y el padrón por internet o por teléfono.");

// X: no title names the earlier service; the earlier question's own keyword search brings an unrelated page too.
const bulkyIt = page("bulkyIt", "bulky", "Ritiro ingombranti", "Il ritiro a domicilio di mobili e divani si prenota al numero verde. È gratuito fino a 3 pezzi.");
const marketIt = page("marketIt", "market", "Mercatino dell'usato", "Al mercatino puoi vendere un mobile vecchio: il posto costa 15 euro a giornata.");
const ciePriceIt = page("ciePriceIt", "card", "Carta d'identità elettronica: costo", "Il costo della carta d'identità elettronica è di 22,21 euro.");

const CASES: FollowUpCase[] = [
  C("P1-pass.it", "it", ["Quanto costa la carta d'identità elettronica?"], "E il passaporto?", [passIt], [cieIt], [cieIt], "passport", ["passIt"]),
  C("P2-pass.en", "en", ["How much is the electronic identity card?"], "And the passport?", [passEn], [cieEn], [cieEn], "passport", ["passEn"]),
  C("P3-pass.de", "de", ["Was kostet der elektronische Personalausweis?"], "Und der Reisepass?", [passDe], [cieDe], [cieDe], "passport", ["passDe"]),
  C("P4-pass.es", "es", ["¿Cuánto cuesta el documento de identidad electrónico?"], "¿Y el pasaporte?", [passEs], [cieEs], [cieEs], "passport", ["passEs"]),
  C("P5-pass.fr", "fr", ["Combien coûte la carte d'identité électronique ?"], "Et le passeport ?", [passFr], [cieFr], [cieFr], "passport", ["passFr"]),
  C("P6-pass-noown.it", "it", ["Quanto costa la carta d'identità elettronica?"], "E quanto costa il passaporto?", [], [cieIt], [cieIt], "passport", ["nothing"]),
  C("P7-control.it", "it", ["Quanto costa la carta d'identità elettronica?"], "E il passaporto?", [passIt], [ciePlainIt], [ciePlainIt], "passport", ["passIt"]),
  C("Q1-tobook.en", "en", ["How do I apply for the electronic identity card?"], "Do I need to book?", [booksEn], [cieEn], [cieEn], "card", ["cieEn", "nothing"]),
  C("Q2-tobook-noown.en", "en", ["How do I apply for the electronic identity card?"], "Do I have to book?", [], [cieEn], [cieEn], "card", ["cieEn"]),
  C("Q3-torenew.en", "en", ["How do I get the electronic identity card?"], "Is it possible to renew it?", [], [cieRenewEn], [cieRenewEn], "card", ["cieRenewEn"]),
  C("Q4-bycard.en", "en", ["How much is the electronic identity card?"], "Can I pay by card?", [], [cieEn], [cieEn], "card", ["cieEn", "nothing"]),
  C("H1-contrib.it", "it", ["Come iscrivo mio figlio alla mensa scolastica?"], "E il contributo?", [contribIt], [canteenIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("H2-cert.it", "it", ["Come iscrivo mio figlio alla mensa scolastica?"], "E il certificato?", [certIt], [canteenIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("H3-refund.en", "en", ["How do I enrol my child for school meals?"], "And the refund?", [refundEn], [canteenEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("H4-refund.de", "de", ["Wie melde ich mein Kind zum Schulessen an?"], "Und die Erstattung?", [refundDe], [canteenDe], [canteenDe], "canteen", ["canteenDe", "nothing"]),
  C("H5-refund.fr", "fr", ["Comment inscrire mon enfant à la cantine scolaire ?"], "Et le remboursement ?", [refundFr], [canteenFr], [canteenFr], "canteen", ["canteenFr", "nothing"]),
  C("Y1-sincita.es", "es", ["¿Cómo inscribo a mi hijo en el comedor escolar?"], "¿Y sin cita previa?", [citaEs], [canteenEs], [canteenEs], "canteen", ["canteenEs", "nothing"]),
  C("X1-divano.it", "it", ["Come faccio a buttare il divano vecchio?"], "E quanto costa?", [ciePriceIt], [], [bulkyIt], "bulky", ["bulkyIt", "nothing"]),
  C("X2-divano-market.it", "it", ["Come faccio a buttare il divano vecchio?"], "E quanto costa?", [ciePriceIt, marketIt], [], [marketIt, bulkyIt], "bulky", ["bulkyIt", "nothing"]),
  C("V1-rw.it", "it", ["Quanto costa la carta d'identità elettronica?"], "E il passaporto?", [cieIt], [cieIt], [cieIt], "passport", ["nothing"], { rewrite: "Quanto costa il passaporto?" }),
  C("V2-rw-fail.it", "it", ["Quanto costa la carta d'identità elettronica?"], "E il passaporto?", [cieIt], [cieIt], [cieIt], "passport", ["nothing"], { rewrite: "Quanto costa il passaporto?", fail: "also" }),
  C("W1-cheora.it", "it", ["Quali sono gli orari della biblioteca?"], "E a che ora la aprono il sabato?", [], [page("lib", "library", "Orari della biblioteca", "La biblioteca apre il sabato alle 9.")], undefined, "library", ["lib"]),
];

/** Right on release/1.0.55 as well: they must stay right. */
// Q4 «Can I pay by card?» after the electronic identity card: «card» is the identity card's own word, and its title
// «Electronic identity card» has two more of its own, so it does not name what is asked: nothing, a miss.
const RIGHT_BEFORE = new Set(["Q2-tobook-noown.en", "Q3-torenew.en", "W1-cheora.it"]);

describe("follow-up probes of the sixth review", () => {
  for (const c of CASES) {
    it(c.id, async () => {
      const o = await runCase(c);
      expect(o.verdict, o.why.join("; ")).not.toBe("wrong");
      if (RIGHT_BEFORE.has(c.id)) expect(o.verdict, o.why.join("; ")).toBe("right");
    });
  }
});

// Five routing rules pinned by a case each: «il» opens a phrase when no language is detected; a follow-up naming only a
// generic word narrows; English "to", "by" and "from" open a phrase; "citizen" and its forms are generic; Italian
// interrogative determiners keep the object pronoun after them a pronoun.
const cardBolloless = page("cardNoStamp", "card", "CIE", "La carta d'identità elettronica costa 22,21 euro e si paga allo sportello.");
const stampIt = page("stampIt", "stamps", "Marca da bollo digitale", "La marca da bollo digitale da 16 euro si acquista online con pagoPA per i certificati.");
const tariIt = page("tariIt", "tari", "TARI: come si paga", "La TARI si paga con il modello F24 o con pagoPA in due rate, a maggio e a novembre.");
const deskIt = page("deskIt", "desk", "Ufficio relazioni con il pubblico", "L'ufficio per il cittadino riceve il lunedì e il giovedì dalle 9 alle 12.");
const tariEn = page("tariEn", "tari", "Waste tax (TARI): how to pay", "Pay the waste tax with the F24 form or pagoPA in two instalments, in May and November. Foreign residents pay the same way.");
const abroadEn = page("abroadEn", "aire", "Abroad: registry of residents abroad", "Residents moving abroad must enrol in the registry of residents abroad within 90 days.");
const deskEn = page("deskEn", "desk", "Citizen desk", "The citizen desk answers questions and takes complaints on Monday and Thursday mornings.");
const nurseryIt = page("nurseryIt", "nursery", "Asilo nido comunale", "L'asilo nido accoglie i bambini dai 3 mesi ai 3 anni di età. Le domande si presentano a marzo.");
const RULES: FollowUpCase[] = [
  C("R1-undetected.it", "it", ["CIE?"], "Si paga il bollo?", [stampIt], [cardBolloless], [cardBolloless], "card", ["nothing"]),
  C("R2-generic.it", "it", ["Come si paga la TARI?"], "E per il cittadino?", [deskIt], [tariIt], [tariIt], "tari", ["tariIt", "nothing"]),
  C("R3-from.en", "en", ["How do I pay the waste tax?"], "And from abroad?", [abroadEn], [tariEn], [tariEn], "tari", ["nothing"]),
  C("R4-citizen.en", "en", ["How do I pay the waste tax?"], "And for a foreign citizen?", [deskEn], [tariEn], [tariEn], "tari", ["tariEn", "nothing"]),
  C("R5-interrog.it", "it", ["Come si iscrive una bambina all'asilo nido?"], "Fino a che età le accolgono?", [], [nurseryIt], [nurseryIt], "nursery", ["nurseryIt"]),
];

describe("follow-up routing rules, one case each", () => {
  for (const c of RULES) {
    it(c.id, async () => {
      const o = await runCase(c);
      expect(o.verdict, o.why.join("; ")).toBe(c.id === "R2-generic.it" ? "miss" : "right");
    });
  }
});
