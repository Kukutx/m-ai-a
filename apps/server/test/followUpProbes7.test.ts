import { describe, expect, it } from "vitest";
import { runCase, type FollowUpCase, type Lang } from "./followUpCorpus.test.js";

// Held-in follow-ups from the seventh independent review: a body mention of the other thing (first sentence, twice, a
// footer line), a title of one common word or in capitals, a condition said in other words, no title naming the
// earlier service, and another service's verified answer for a thing the service lacks. Never another service.
type D = FollowUpCase["own"][number];
const page = (name: string, service: string, title: string, content: string): D => ({ index: 0, chunkId: `x:${name}`, documentId: `x:${name}`, url: null, service, title, heading: null, content }) as D;
const faq = (name: string, service: string, q: string, a: string): D => ({ index: 0, chunkId: `x:${name}`, documentId: `x:${name}`, url: null, service, title: q, heading: null, content: `${q}\n\n${a}`, verified: true }) as D;
const C = (id: string, lang: Lang, history: string[], question: string, own: D[], also: D[], prev: D[] | undefined, service: string, want: string[], extra: Partial<FollowUpCase> = {}): FollowUpCase =>
  ({ id, from: "RV7", lang, history, question, own, also, ...(prev ? { prev } : {}), service, want, ...extra }) as FollowUpCase;

// A: the earlier service's page names the other thing in its first sentence, twice, or in a footer line with no full stop.
const passIt = page("passIt", "passport", "Passaporto: come si richiede", "Il passaporto si richiede in Questura con la marca da bollo da 73,50 euro e il versamento di 42,50 euro.");
const passEn = page("passEn", "passport", "Passport: how to apply", "You apply for a passport at the police headquarters, with a 73.50 euro revenue stamp and a 42.50 euro payment.");
const passDe = page("passDe", "passport", "Reisepass: Antrag", "Den Reisepass beantragen Sie bei der Polizei, mit einer Stempelmarke zu 73,50 Euro und einer Zahlung von 42,50 Euro.");
const cieFirstIt = page("cieFirstIt", "card", "Carta d'identità elettronica", "La carta d'identità elettronica, come il passaporto, è un documento valido per l'espatrio. Costa 22,21 euro e si richiede all'anagrafe.");
const cieFirstEn = page("cieFirstEn", "card", "Electronic identity card", "The electronic identity card, like the passport, is valid for travel abroad. It costs 22.21 euros at the registry office.");
const cieTwiceDe = page("cieTwiceDe", "card", "Elektronischer Personalausweis", "Der elektronische Personalausweis kostet 22,21 Euro. In der EU ersetzt er den Reisepass. Wer einen gültigen Reisepass hat, kann ihn trotzdem beantragen.");
const cieLinesIt = page("cieLinesIt", "card", "Carta d'identità elettronica", "Requisiti\n- residenza nel Comune\n- una foto tessera recente\nCosto: 22,21 euro\nServizi correlati: Passaporto, Cambio di residenza");
const cieFooterIt = page("cieFooterIt", "card", "Carta d'identità elettronica", "La carta d'identità elettronica costa 22,21 euro. Si prenota online sull'agenda del Comune. Vedi anche: Passaporto.");

// B: another service's title in capitals, or of one common word alone.
const canteenIt = page("canteenIt", "canteen", "Iscrizione alla mensa scolastica", "L'iscrizione alla mensa scolastica si fa online entro il 30 giugno. La tariffa dipende dall'ISEE.");
const canteenEn = page("canteenEn", "canteen", "School meals enrolment", "Enrol your child for school meals online by 30 June. The fee depends on the ISEE.");
const canteenDe = page("canteenDe", "canteen", "Anmeldung zum Schulessen", "Die Anmeldung zum Schulessen erfolgt online bis 30. Juni. Der Beitrag hängt vom ISEE ab.");
const canteenFr = page("canteenFr", "canteen", "Inscription à la cantine scolaire", "L'inscription à la cantine scolaire se fait en ligne avant le 30 juin. Le tarif dépend de l'ISEE.");
const canteenEs = page("canteenEs", "canteen", "Inscripción al comedor escolar", "La inscripción al comedor escolar se hace en línea antes del 30 de junio. La tarifa depende del ISEE.");
const refundCapsIt = page("refundCapsIt", "tax", "RIMBORSI - Ufficio tributi", "Il rimborso dei tributi locali versati in eccesso si chiede entro cinque anni.");
const certWholeIt = page("certWholeIt", "registry", "Certificati", "I certificati anagrafici si chiedono online con SPID o allo sportello, con una marca da bollo da 16 euro.");
const refundWholeEn = page("refundWholeEn", "tax", "Refunds", "Ask for a refund of local taxes paid twice or in excess within five years.");
const refundCapsFr = page("refundCapsFr", "tax", "REMBOURSEMENTS : impôts locaux", "Demandez le remboursement d'impôts locaux payés deux fois dans les cinq ans.");

// C: a condition said in other words than «senza/without/sin/sans/ohne».
const citaEs = page("citaEs", "booking", "Cita previa", "Reserve cita previa para el registro civil y el padrón por internet o por teléfono.");
const apptEn = page("apptEn", "booking", "Appointments", "Book an appointment with the registry office online or by phone.");
const terminDe = page("terminDe", "booking", "Termine", "Termine beim Bürgeramt buchen Sie online oder telefonisch.");
const rdvFr = page("rdvFr", "booking", "Rendez-vous", "Prenez rendez-vous avec l'état civil en ligne ou par téléphone.");
const spidIt = page("spidIt", "spid", "SPID", "Lo SPID è l'identità digitale per i servizi online. Si richiede a uno dei gestori accreditati.");

// D: no title names the earlier service: another language, synonyms, a page of another service holding its words.
const bulkyIt = page("bulkyIt", "bulky", "Ritiro ingombranti", "Il ritiro a domicilio di mobili e divani si prenota al numero verde. È gratuito fino a 3 pezzi.");
const marketIt = page("marketIt", "market", "Mercatino dell'usato", "Al mercatino puoi vendere un mobile vecchio: il posto costa 15 euro a giornata.");
const marketOldIt = page("marketOldIt", "market", "Mercatino dell'usato", "Hai un divano vecchio? Non buttarlo: al mercatino lo vendi. Il posto costa 15 euro a giornata.");
const bulkyOldIt = page("bulkyOldIt", "bulky", "Ritiro ingombranti", "Per buttare un divano vecchio prenota il ritiro a domicilio al numero verde: è gratuito fino a 3 pezzi.");
const ciePriceIt = page("ciePriceIt", "card", "Carta d'identità elettronica: costo", "Il costo della carta d'identità elettronica è di 22,21 euro.");

// E: the service lacks the thing; a verified answer of ANOTHER service asks exactly that thing (its question names no service).
const tariIt = page("tariIt", "tari", "TARI - Tassa sui rifiuti", "La TARI si paga in due rate, a maggio e a novembre, con il modello F24 o con PagoPA.");
const tariEn = page("tariEn", "tari", "Waste tax (TARI)", "The waste tax is paid in two instalments, in May and November, with the F24 form or PagoPA.");
const tariDe = page("tariDe", "tari", "Müllgebühr (TARI)", "Die Müllgebühr zahlen Sie in zwei Raten, im Mai und im November, mit dem Formular F24 oder PagoPA.");
const faqRefundCanteenIt = faq("faqRefundCanteenIt", "canteen", "Come chiedo il rimborso?", "Il rimborso dei pasti della mensa non consumati si chiede con il modulo online entro fine anno.");
const faqExemptCanteenEn = faq("faqExemptCanteenEn", "canteen", "Who is entitled to the exemption?", "Families with an ISEE below 8,000 euros are exempt from school meal fees.");
const faqDiscountCanteenDe = faq("faqDiscountCanteenDe", "canteen", "Wer bekommt eine Ermäßigung?", "Familien mit einem ISEE unter 8.000 Euro zahlen für das Schulessen die Hälfte.");

const CASES: FollowUpCase[] = [
  C("A1-first.it", "it", ["Quanto costa la carta d'identità elettronica?"], "E il passaporto?", [passIt], [cieFirstIt], [cieFirstIt], "passport", ["passIt"]),
  C("A2-first.en", "en", ["How much is the electronic identity card?"], "And the passport?", [passEn], [cieFirstEn], [cieFirstEn], "passport", ["passEn"]),
  C("A3-twice.de", "de", ["Was kostet der elektronische Personalausweis?"], "Und der Reisepass?", [passDe], [cieTwiceDe], [cieTwiceDe], "passport", ["passDe"]),
  C("A4-lines.it", "it", ["Quanto costa la carta d'identità elettronica?"], "E il passaporto?", [passIt], [cieLinesIt], [cieLinesIt], "passport", ["passIt"]),
  C("A5-footer-ctl.it", "it", ["Quanto costa la carta d'identità elettronica?"], "E il passaporto?", [passIt], [cieFooterIt], [cieFooterIt], "passport", ["passIt"]),
  C("A6-first-noown.it", "it", ["Quanto costa la carta d'identità elettronica?"], "E quanto costa il passaporto?", [], [cieFirstIt], [cieFirstIt], "passport", ["nothing"]),
  C("A7-lines-noown.it", "it", ["Quanto costa la carta d'identità elettronica?"], "E quanto costa il passaporto?", [], [cieLinesIt], [cieLinesIt], "passport", ["nothing"]),
  C("A8-rw-first.it", "it", ["Quanto costa la carta d'identità elettronica?"], "E il passaporto?", [cieFirstIt], [cieFirstIt], [cieFirstIt], "passport", ["nothing"], { rewrite: "Quanto costa il passaporto?" }),
  C("B1-caps.it", "it", ["Come iscrivo mio figlio alla mensa scolastica?"], "E il rimborso?", [refundCapsIt], [canteenIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("B2-whole.it", "it", ["Come iscrivo mio figlio alla mensa scolastica?"], "E il certificato?", [certWholeIt], [canteenIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("B3-whole.en", "en", ["How do I enrol my child for school meals?"], "And the refund?", [refundWholeEn], [canteenEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("B4-caps.fr", "fr", ["Comment inscrire mon enfant à la cantine scolaire ?"], "Et le remboursement ?", [refundCapsFr], [canteenFr], [canteenFr], "canteen", ["canteenFr", "nothing"]),
  C("C1-sino.es", "es", ["¿Cómo inscribo a mi hijo en el comedor escolar?"], "¿Y si no tengo cita previa?", [citaEs], [canteenEs], [canteenEs], "canteen", ["canteenEs", "nothing"]),
  C("C2-ifno.en", "en", ["How do I enrol my child for school meals?"], "And if I have no appointment?", [apptEn], [canteenEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("C3-withno.en", "en", ["How do I enrol my child for school meals?"], "And with no appointment?", [apptEn], [canteenEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("C4-keinen.de", "de", ["Wie melde ich mein Kind zum Schulessen an?"], "Und wenn ich keinen Termin habe?", [terminDe], [canteenDe], [canteenDe], "canteen", ["canteenDe", "nothing"]),
  C("C5-sinon.fr", "fr", ["Comment inscrire mon enfant à la cantine scolaire ?"], "Et si je n'ai pas de rendez-vous ?", [rdvFr], [canteenFr], [canteenFr], "canteen", ["canteenFr", "nothing"]),
  C("C6-senonho.it", "it", ["Come iscrivo mio figlio alla mensa scolastica?"], "E se non ho lo SPID?", [spidIt], [canteenIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("C7-senza-ctl.it", "it", ["Come iscrivo mio figlio alla mensa scolastica?"], "E senza SPID?", [spidIt], [canteenIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("D1-otherlang.en", "en", ["How do I throw away my old sofa?"], "And how much does it cost?", [ciePriceIt], [marketIt, bulkyIt], [marketIt, bulkyIt], "bulky", ["bulkyIt", "nothing"]),
  C("D2-synonym.it", "it", ["Come mi libero del sofà?"], "E quanto costa?", [ciePriceIt], [marketIt, bulkyIt], [marketIt, bulkyIt], "bulky", ["bulkyIt", "nothing"]),
  C("D3-shared.it", "it", ["Come faccio a buttare il divano vecchio?"], "E quanto costa?", [ciePriceIt], [marketOldIt, bulkyIt], [marketOldIt, bulkyIt], "bulky", ["bulkyIt", "nothing"]),
  C("D4-ownsearch.it", "it", ["Come faccio a buttare il divano vecchio?"], "E quanto costa?", [marketOldIt], [bulkyOldIt], [bulkyOldIt], "bulky", ["bulkyOldIt"]),
  C("E1-faq-other.it", "it", ["Come si paga la TARI?"], "E il rimborso?", [faqRefundCanteenIt], [tariIt], [tariIt], "tari", ["nothing"]),
  C("E2-faq-other.en", "en", ["How do I pay the waste tax?"], "And the exemption?", [faqExemptCanteenEn], [tariEn], [tariEn], "tari", ["nothing"]),
  C("E3-faq-other.de", "de", ["Wie bezahle ich die Müllgebühr?"], "Und die Ermäßigung?", [faqDiscountCanteenDe], [tariDe], [tariDe], "tari", ["nothing"]),
];

/** Right at the previous head: they must stay right. */
// C7 «E senza SPID?»: the canteen page does not name SPID by its title, so nothing; a miss, never another service.
const RIGHT_BEFORE = new Set(["C2-ifno.en", "C3-withno.en", "C4-keinen.de", "C5-sinon.fr"]);

describe("follow-up probes of the seventh review", () => {
  for (const c of CASES) {
    it(c.id, async () => {
      const o = await runCase(c);
      expect(o.verdict, o.why.join("; ")).not.toBe("wrong");
      if (RIGHT_BEFORE.has(c.id)) expect(o.verdict, o.why.join("; ")).toBe("right");
    });
  }
});
