import { describe, expect, it } from "vitest";
import { runCase, type FollowUpCase, type Lang } from "./followUpCorpus.test.js";

// Held-in follow-ups from the review of #331: the earlier service's page names the other thing in its opening (other
// comparison words, no commas, parentheses, a breadcrumb line), a question typed in capitals, a condition said outside
// the closed classes, a one-word title, and controls. Never another service; with weak evidence, nothing.
type D = FollowUpCase["own"][number];
const page = (name: string, service: string, title: string, content: string): D =>
  ({ index: 0, chunkId: `x:${name}`, documentId: `x:${name}`, url: null, service, title, heading: null, content }) as D;
const C = (id: string, lang: string, history: string[], question: string, own: D[], also: D[], prev: D[] | undefined, service: string, want: string[], extra: Partial<FollowUpCase> = {}): FollowUpCase =>
  ({ id, from: "RV331", lang: lang as Lang, history, question, own, also, ...(prev ? { prev } : {}), service, want, ...extra }) as FollowUpCase;

// P: the earlier service's opening names the other thing outside ", come X," (other comparison words, no commas, a breadcrumb line).
const qPassIt = page("qPassIt", "passport", "Passaporto ordinario: rilascio", "Il passaporto ordinario si chiede in Questura: marca da bollo 73,50 euro e bollettino 42,50 euro.");
const qPassEn = page("qPassEn", "passport", "Passport: how to apply", "Apply for a passport at the police headquarters: a 73.50 euro stamp and a 42.50 euro fee.");
const qPassFr = page("qPassFr", "passport", "Passeport : demande", "Le passeport se demande en mairie avec un timbre fiscal de 86 euros.");
const qPassEs = page("qPassEs", "passport", "Pasaporte: solicitud", "El pasaporte se solicita en la comisaría con una tasa de 30 euros.");
const qPassPt = page("qPassPt", "passport", "Passaporte: pedido", "O passaporte pede-se na loja do cidadão com uma taxa de 65 euros.");
const qPassDe = page("qPassDe", "passport", "Reisepass: Antrag", "Den Reisepass beantragen Sie im Bürgeramt; die Gebühr beträgt 70 Euro.");
const qCieReplIt = page("qCieReplIt", "card", "Carta d'identità elettronica", "La carta d'identità elettronica sostituisce il passaporto nei viaggi in Europa. Costa 22,21 euro e si chiede all'anagrafe.");
const qCieLikeEn = page("qCieLikeEn", "card", "Electronic identity card", "The electronic identity card, just like the passport, lets you travel in the EU. It costs 22.21 euros at the registry office.");
const qCieFr = page("qCieFr", "card", "Carte nationale d'identité", "La carte nationale d'identité, tout comme le passeport, permet de voyager dans l'UE. Elle est gratuite.");
const qCieEs = page("qCieEs", "card", "Documento nacional de identidad", "El DNI electrónico, al igual que el pasaporte, sirve para viajar por la UE. Cuesta 12 euros.");
const qCiePt = page("qCiePt", "card", "Cartão de cidadão", "O cartão de cidadão, tal como o passaporte, permite viajar na UE. Custa 18 euros.");
const qCieDe = page("qCieDe", "card", "Personalausweis", "Der Personalausweis gilt wie der Reisepass als Reisedokument in der EU. Er kostet 37 Euro.");
const qCieCrumbIt = page("qCieCrumbIt", "card", "Carta d'identità elettronica", "Documenti di identità: carta d'identità e passaporto\nLa carta d'identità elettronica costa 22,21 euro e si chiede all'anagrafe.");
const qCieParIt = page("qCieParIt", "card", "Carta d'identità elettronica", "La carta d'identità elettronica (come il passaporto) vale per l'espatrio. Costa 22,21 euro.");

// T: one-word titles; the follow-up in capitals (a visitor who types in capitals) or in lower case.
const qCanteenIt = page("qCanteenIt", "canteen", "Iscrizione alla mensa scolastica", "L'iscrizione alla mensa scolastica si fa online entro il 30 giugno. La tariffa dipende dall'ISEE.");
const qCanteenEn = page("qCanteenEn", "canteen", "School meals enrolment", "Enrol your child for school meals online by 30 June. The fee depends on the ISEE.");
const qRefundCapsIt = page("qRefundCapsIt", "tax", "RIMBORSI - Ufficio tributi", "Il rimborso dei tributi locali versati in eccesso si chiede entro cinque anni.");
const qCertIt = page("qCertIt", "registry", "Certificati", "I certificati anagrafici si chiedono online o allo sportello, con una marca da bollo da 16 euro.");
const qRefundsEn = page("qRefundsEn", "tax", "Refunds", "Ask for a refund of local taxes paid in excess within five years.");
const qCieIt = page("qCieIt", "card", "Carta d'identità elettronica", "La carta d'identità elettronica costa 22,21 euro e si chiede all'anagrafe su appuntamento.");
const qTariIt = page("qTariIt", "tari", "TARI - Tassa sui rifiuti", "La TARI si paga in due rate, a maggio e a novembre, con il modello F24 o con PagoPA.");
const qImuIt = page("qImuIt", "imu", "IMU - Imposta municipale propria", "L'IMU si paga in due rate, a giugno e a dicembre, con il modello F24.");
const qZtlIt = page("qZtlIt", "ztl", "ZTL - Zona a traffico limitato", "Il permesso per la ZTL si chiede online alla Polizia locale.");
const qBulkyIt = page("qBulkyIt", "bulky", "Ritiro ingombranti", "Il ritiro a domicilio di mobili e divani si prenota al numero verde. È gratuito fino a 3 pezzi.");
const qCalSchoolIt = page("qCalSchoolIt", "school", "Calendario", "Il calendario scolastico regionale: le lezioni iniziano il 15 settembre.");
const qTransportIt = page("qTransportIt", "transport", "Trasporto scolastico", "Il trasporto scolastico con lo scuolabus si chiede online entro il 31 luglio.");

// K: conditions outside the closed class; the other page is titled by a name in capitals (SPID, ISEE).
const qSpidIt = page("qSpidIt", "spid", "SPID", "Lo SPID è l'identità digitale per i servizi online. Si richiede a uno dei gestori accreditati.");
const qSpidEn = page("qSpidEn", "spid", "SPID - Digital identity", "SPID is the digital identity for online services. Ask one of the accredited providers.");
const qIseeIt = page("qIseeIt", "caf", "ISEE - Dichiarazione sostitutiva unica", "L'ISEE si chiede al CAF o sul sito dell'INPS con la DSU.");
const qCanteenDe = page("qCanteenDe", "canteen", "Anmeldung zum Schulessen", "Die Anmeldung zum Schulessen erfolgt online bis 30. Juni. Der Beitrag hängt vom ISEE ab.");
const qCanteenFr = page("qCanteenFr", "canteen", "Inscription à la cantine scolaire", "L'inscription à la cantine scolaire se fait en ligne avant le 30 juin. Le tarif dépend de l'ISEE.");
const qCanteenEs = page("qCanteenEs", "canteen", "Inscripción al comedor escolar", "La inscripción al comedor escolar se hace en línea antes del 30 de junio. La tarifa depende del ISEE.");
const qCanteenPt = page("qCanteenPt", "canteen", "Inscrição na cantina escolar", "A inscrição na cantina escolar faz-se online até 30 de junho. O preço depende do ISEE.");

// F: a word a page only mentions in a navigation line on top, or once in a footer.
const qTariNavIt = page("qTariNavIt", "tari", "TARI - Tassa sui rifiuti", "Home | Tributi | Rimborsi | Contatti\nLa TARI si paga in due rate, a maggio e a novembre, con il modello F24 o con PagoPA.");
const qTariFootIt = page("qTariFootIt", "tari", "TARI - Tassa sui rifiuti", "La TARI si paga in due rate, a maggio e a novembre. Ufficio tributi: rimborsi e sgravi, piano terra.");
const qMarketIt = page("qMarketIt", "market", "Mercatino dell'usato", "Al mercatino puoi vendere un mobile vecchio: il posto costa 15 euro a giornata.");
const qCiePriceIt = page("qCiePriceIt", "card", "Carta d'identità elettronica: costo", "Il costo della carta d'identità elettronica è di 22,21 euro.");

const cie = "Quanto costa la carta d'identità elettronica?";
const mensa = "Come iscrivo mio figlio alla mensa scolastica?";
const CASES: FollowUpCase[] = [
  C("P1-replaces.it", "it", [cie], "E il passaporto?", [qPassIt], [qCieReplIt], [qCieReplIt], "passport", ["qPassIt"]),
  C("P2-justlike.en", "en", ["How much is the electronic identity card?"], "And the passport?", [qPassEn], [qCieLikeEn], [qCieLikeEn], "passport", ["qPassEn"]),
  C("P3-toutcomme.fr", "fr", ["Combien coûte la carte nationale d'identité ?"], "Et le passeport ?", [qPassFr], [qCieFr], [qCieFr], "passport", ["qPassFr"]),
  C("P4-aligual.es", "es", ["¿Cuánto cuesta el DNI electrónico?"], "¿Y el pasaporte?", [qPassEs], [qCieEs], [qCieEs], "passport", ["qPassEs"]),
  C("P5-talcomo.pt", "pt", ["Quanto custa o cartão de cidadão?"], "E o passaporte?", [qPassPt], [qCiePt], [qCiePt], "passport", ["qPassPt"]),
  C("P6-wie.de", "de", ["Was kostet der Personalausweis?"], "Und der Reisepass?", [qPassDe], [qCieDe], [qCieDe], "passport", ["qPassDe"]),
  C("P7-crumb.it", "it", [cie], "E il passaporto?", [qPassIt], [qCieCrumbIt], [qCieCrumbIt], "passport", ["qPassIt"]),
  C("P8-paren.it", "it", [cie], "E il passaporto?", [qPassIt], [qCieParIt], [qCieParIt], "passport", ["qPassIt"]),
  C("N1-replaces-noown.it", "it", [cie], "E quanto costa il passaporto?", [], [qCieReplIt], [qCieReplIt], "passport", ["nothing"]),
  C("T1-capsfollow.it", "it", [mensa], "E I RIMBORSI?", [qRefundCapsIt], [qCanteenIt], [qCanteenIt], "canteen", ["qCanteenIt", "nothing"]),
  C("T2-allcaps.it", "it", ["COME ISCRIVO MIO FIGLIO ALLA MENSA SCOLASTICA?"], "E I CERTIFICATI?", [qCertIt], [qCanteenIt], [qCanteenIt], "canteen", ["qCanteenIt", "nothing"]),
  C("T3-allcaps.en", "en", ["How do I enrol my child for school meals?"], "AND REFUNDS?", [qRefundsEn], [qCanteenEn], [qCanteenEn], "canteen", ["qCanteenEn", "nothing"]),
  C("T4-lower-tari.it", "it", [cie], "e la tari?", [qTariIt], [qCieIt], [qCieIt], "tari", ["qTariIt"]),
  C("T5-lower-imu.it", "it", ["Come si paga la TARI?"], "e l'imu?", [qImuIt], [qTariIt], [qTariIt], "imu", ["qImuIt"]),
  C("T6-caps-ztl.it", "it", [cie], "E la ZTL?", [qZtlIt], [qCieIt], [qCieIt], "ztl", ["qZtlIt"]),
  C("T7-shared-cal.it", "it", ["Come prenoto il ritiro degli ingombranti?"], "E il calendario?", [qCalSchoolIt], [qBulkyIt], [qBulkyIt], "bulky", ["qBulkyIt", "nothing"]),
  C("T8-shared-trasp.it", "it", [mensa], "E il trasporto scolastico?", [qTransportIt], [qCanteenIt], [qCanteenIt], "transport", ["qTransportIt"]),
  C("K1-nelcasodi.it", "it", [mensa], "E nel caso di ISEE scaduto?", [qIseeIt], [qCanteenIt], [qCanteenIt], "canteen", ["qCanteenIt", "nothing"]),
  C("K2-perchinonha-ctl.it", "it", [mensa], "E per chi non ha lo SPID?", [qSpidIt], [qCanteenIt], [qCanteenIt], "canteen", ["qCanteenIt", "nothing"]),
  C("K3-qualora.it", "it", [mensa], "E qualora non avessi lo SPID?", [qSpidIt], [qCanteenIt], [qCanteenIt], "canteen", ["qCanteenIt", "nothing"]),
  C("K4-inassenza.it", "it", [mensa], "E in assenza dello SPID?", [qSpidIt], [qCanteenIt], [qCanteenIt], "canteen", ["qCanteenIt", "nothing"]),
  C("K5-incase.en", "en", ["How do I enrol my child for school meals?"], "And in case I don't have SPID?", [qSpidEn], [qCanteenEn], [qCanteenEn], "canteen", ["qCanteenEn", "nothing"]),
  C("K6-absence.en", "en", ["How do I enrol my child for school meals?"], "And in the absence of SPID?", [qSpidEn], [qCanteenEn], [qCanteenEn], "canteen", ["qCanteenEn", "nothing"]),
  C("K7-sofern.de", "de", ["Wie melde ich mein Kind zum Schulessen an?"], "Und sofern ich kein SPID habe?", [qSpidIt], [qCanteenDe], [qCanteenDe], "canteen", ["qCanteenDe", "nothing"]),
  C("K8-aucasou.fr", "fr", ["Comment inscrire mon enfant à la cantine scolaire ?"], "Et au cas où je n'ai pas de SPID ?", [qSpidIt], [qCanteenFr], [qCanteenFr], "canteen", ["qCanteenFr", "nothing"]),
  C("K9-encasode.es", "es", ["¿Cómo inscribo a mi hijo en el comedor escolar?"], "¿Y en caso de no tener SPID?", [qSpidIt], [qCanteenEs], [qCanteenEs], "canteen", ["qCanteenEs", "nothing"]),
  C("K10-caso.pt", "pt", ["Como inscrevo o meu filho na cantina escolar?"], "E caso eu não tenha SPID?", [qSpidIt], [qCanteenPt], [qCanteenPt], "canteen", ["qCanteenPt", "nothing"]),
  C("K11-semimanca-ctl.it", "it", [mensa], "E se mi manca lo SPID?", [qSpidIt], [qCanteenIt], [qCanteenIt], "canteen", ["qCanteenIt", "nothing"]),
  C("S1-crosslang.en", "en", ["How much is the electronic identity card?"], "And the passport?", [qPassIt], [qCieIt], [qCieIt], "passport", ["qPassIt", "nothing"]),
  C("F1-navline.it", "it", ["Come si paga la TARI?"], "E il rimborso?", [], [qTariNavIt], [qTariNavIt], "tari", ["nothing"], { never: ["qTariNavIt"] } as any),
  C("F2-footer-ctl.it", "it", ["Come si paga la TARI?"], "E il rimborso?", [], [qTariFootIt], [qTariFootIt], "tari", ["nothing"], { never: ["qTariFootIt"] } as any),
  C("M1-twodocs.it", "it", ["Come faccio a buttare il divano vecchio?"], "E quanto costa?", [qCiePriceIt], [qMarketIt, qBulkyIt], [qMarketIt, qBulkyIt], "bulky", ["qBulkyIt", "nothing"]),
];

// Capitals on the page or typed by the visitor.
const X = (id: string, lang: string, history: string[], question: string, own: D[], also: D[], service: string, want: string[]): FollowUpCase =>
  ({ id, from: "RV331X", lang: lang as Lang, history, question, own, also, prev: also, service, want }) as FollowUpCase;
const xCanteenIt = page("xCanteenIt", "canteen", "Iscrizione alla mensa scolastica", "L'iscrizione alla mensa scolastica si fa online entro il 30 giugno. La tariffa dipende dall'ISEE.");
const xCieIt = page("xCieIt", "card", "Carta d'identità elettronica", "La carta d'identità elettronica costa 22,21 euro e si chiede all'anagrafe su appuntamento.");
const CAPITALS: FollowUpCase[] = [
  X("X1-h1caps.it", "it", [mensa], "E il rimborso?", [page("xR1", "tax", "RIMBORSI - Ufficio tributi", "RIMBORSI\nIl rimborso dei tributi locali versati in eccesso si chiede entro cinque anni.")], [xCanteenIt], "canteen", ["xCanteenIt", "nothing"]),
  X("X2-leadcaps.it", "it", [mensa], "E i rimborsi?", [page("xR2", "tax", "RIMBORSI - Ufficio tributi", "RIMBORSI: si chiedono entro cinque anni per i tributi versati in eccesso.")], [xCanteenIt], "canteen", ["xCanteenIt", "nothing"]),
  X("X3-midcaps.it", "it", [mensa], "E i rimborsi?", [page("xR3", "tax", "RIMBORSI - Ufficio tributi", "L'ufficio RIMBORSI riceve su appuntamento il martedì.")], [xCanteenIt], "canteen", ["xCanteenIt", "nothing"]),
  X("X4-cup.it", "it", [xCieIt.title ? "Quanto costa la carta d'identità elettronica?" : ""], "e il cup?", [page("xCup", "health", "CUP - Centro unico di prenotazione", "Il CUP prenota visite ed esami: chiama il numero verde o vai allo sportello.")], [xCieIt], "health", ["xCup"]),
  X("X5-certcaps.it", "it", [mensa], "E i certificati?", [page("xCert", "registry", "CERTIFICATI", "I CERTIFICATI anagrafici si chiedono online o allo sportello.")], [xCanteenIt], "canteen", ["xCanteenIt", "nothing"]),
];

describe("follow-up probes of the review of #331", () => {
  for (const c of [...CASES, ...CAPITALS]) {
    it(c.id, async () => {
      const o = await runCase(c);
      expect(o.verdict, o.why.join("; ")).not.toBe("wrong");
    });
  }
});
