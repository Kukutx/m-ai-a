import { describe, expect, it } from "vitest";
import { runCase, type FollowUpCase, type Lang } from "./followUpCorpus.test.js";

// Held-in follow-ups from the review of #341: synonyms, generic titles with a naming heading, lower-case headings,
// two-word own words, acronyms as a switch and as a condition, conditions said outside any list, rewrites that add a
// word, several earlier documents, a thing named only in a breadcrumb or a related-links box. Never another service.
type D = FollowUpCase["own"][number];
const P = (name: string, service: string, title: string, heading: string | null, content: string, doc?: string): D =>
  ({ index: 0, chunkId: `x:${name}`, documentId: `x:${doc ?? name}`, url: null, service, title, heading, content }) as D;
const C = (id: string, lang: string, history: string[], question: string, own: D[], also: D[], service: string, want: string[], extra: Partial<FollowUpCase> = {}): FollowUpCase =>
  ({ id, from: "RV341", lang: lang as Lang, history, question, own, also, prev: also, service, want, ...extra }) as FollowUpCase;

// Earlier services.
const cieIt = P("cieIt", "card", "Carta d'identità elettronica", null, "La carta d'identità elettronica costa 22,21 euro e si chiede all'anagrafe su appuntamento.");
const cieEn = P("cieEn", "card", "Electronic identity card", null, "The electronic identity card costs 22.21 euros at the registry office, by appointment.");
const ausweisDe = P("ausweisDe", "card", "Personalausweis", null, "Der Personalausweis kostet 37 Euro und wird im Bürgeramt beantragt.");
const cniFr = P("cniFr", "card", "Carte nationale d'identité", null, "La carte nationale d'identité est gratuite et se demande en mairie sur rendez-vous.");
const dniEs = P("dniEs", "card", "DNI electrónico", null, "El DNI electrónico cuesta 12 euros y se pide en la comisaría con cita previa.");
const cartaoPt = P("cartaoPt", "card", "Cartão de cidadão", null, "O cartão de cidadão custa 18 euros e pede-se na loja do cidadão.");
const canteenIt = P("canteenIt", "canteen", "Iscrizione alla mensa scolastica", null, "L'iscrizione alla mensa scolastica si fa online entro il 30 giugno. La tariffa dipende dall'ISEE.");
const canteenSpidIt = P("canteenSpidIt", "canteen", "Iscrizione alla mensa scolastica", null, "L'iscrizione alla mensa scolastica si fa online con SPID o CIE entro il 30 giugno. Chi non ha SPID può iscriversi allo sportello scuola.");
const canteenEn = P("canteenEn", "canteen", "School meals enrolment", null, "Enrol your child for school meals online by 30 June. The fee depends on the ISEE.");
const canteenDe = P("canteenDe", "canteen", "Anmeldung zum Schulessen", null, "Die Anmeldung zum Schulessen erfolgt online bis 30. Juni. Der Beitrag hängt vom Einkommen ab.");
const canteenFr = P("canteenFr", "canteen", "Inscription à la cantine scolaire", null, "L'inscription à la cantine scolaire se fait en ligne avant le 30 juin.");
const canteenEs = P("canteenEs", "canteen", "Inscripción al comedor escolar", null, "La inscripción al comedor escolar se hace en línea antes del 30 de junio.");
const canteenPt = P("canteenPt", "canteen", "Inscrição na cantina escolar", null, "A inscrição na cantina escolar faz-se online até 30 de junho.");
const tariIt = P("tariIt", "tari", "TARI - Tassa sui rifiuti", null, "La TARI si paga in due rate, a maggio e a novembre, con il modello F24 o con PagoPA.");
const imuIt = P("imuIt", "imu", "IMU - Imposta municipale propria", null, "L'IMU si paga in due rate, a giugno e a dicembre, con il modello F24.");
const permitIt = P("permitIt", "permit", "Permesso di soggiorno: rinnovo", null, "Il rinnovo del permesso di soggiorno si chiede in Questura con il kit postale, 60 giorni prima della scadenza.");

// Other services, plain or with a generic title and a naming heading.
const passIt = P("passIt", "passport", "Passaporto ordinario: rilascio", null, "Il passaporto ordinario si chiede in Questura: marca da bollo 73,50 euro e bollettino 42,50 euro.");
const passInfoIt = P("passInfoIt", "passport", "Informazioni", "Passaporto: come richiederlo", "Si chiede in Questura con marca da bollo da 73,50 euro e bollettino da 42,50 euro.");
const permitFaqEn = P("permitFaqEn", "permit", "FAQ", "how to renew a residence permit", "Apply at the police headquarters with the postal kit, 60 days before it expires.");
const permitEn = P("permitEn", "permit", "Residence permit: renewal", null, "Renew your residence permit at the police headquarters with the postal kit.");
const passFormDe = P("passFormDe", "passport", "Formulare", "reisepass beantragen", "Den Antrag stellen Sie im Bürgeramt; die Gebühr beträgt 70 Euro.");
const sejourFr = P("sejourFr", "permit", "Formulaires", "carte de séjour : renouvellement", "Le renouvellement se demande en préfecture deux mois avant l'expiration.");
const permitModIt = P("permitModIt", "permit", "Modulistica", "permesso di soggiorno", "Il kit per il rinnovo si ritira in posta e si spedisce con raccomandata.");
const cieDemoIt = P("cieDemoIt", "card", "Servizi demografici", "carta d'identità elettronica: costi", "Costa 22,21 euro; si paga allo sportello con PagoPA.");
const cieAcrIt = P("cieAcrIt", "card", "CIE - Carta d'identità elettronica", null, "La CIE si chiede all'anagrafe su appuntamento e costa 22,21 euro.");
const cieAcrEn = P("cieAcrEn", "card", "CIE - Electronic identity card", null, "The CIE is issued by the registry office by appointment and costs 22.21 euros.");
const spidIt = P("spidIt", "spid", "SPID - Identità digitale", null, "Lo SPID è l'identità digitale per i servizi online. Si richiede a uno dei gestori accreditati.");
const spidEn = P("spidEn", "spid", "SPID - Digital identity", null, "SPID is the digital identity for online services. Ask one of the accredited providers.");
const ztlPermIt = P("ztlPermIt", "ztl", "Permessi", "ZTL - zona a traffico limitato", "Il permesso per la ZTL si chiede online alla Polizia locale.");
const ztlIt = P("ztlIt", "ztl", "ZTL - Zona a traffico limitato", null, "Il permesso per la ZTL si chiede online alla Polizia locale.");
const ztlEs = P("ztlEs", "ztl", "ZTL - Zona de tráfico limitado", null, "El permiso para la ZTL se pide en línea a la Policía local.");
const autorPt = P("autorPt", "permit", "Autorização de residência: renovação", null, "A renovação da autorização de residência pede-se online com 30 dias de antecedência.");
const dniCardEs = P("dniCardEs", "card", "DNI electrónico", null, "El DNI electrónico cuesta 12 euros y se pide en la comisaría con cita previa.");
const tariFaqIt = P("tariFaqIt", "tari", "FAQ", "TARI: come pagare", "Si paga in due rate con il modello F24 o con PagoPA.");
const teomFr = P("teomFr", "waste", "TEOM - Taxe d'enlèvement des ordures ménagères", null, "La TEOM est payée avec la taxe foncière.");
const orduresFr = P("orduresFr", "waste", "Taxe sur les ordures ménagères", null, "La taxe sur les ordures ménagères se paie avec la taxe foncière, en octobre.");
// The earlier service's page names the other thing only in a breadcrumb, or in a related-links box (a passage of it).
const cieCrumbIt = P("cieCrumbIt", "card", "Carta d'identità elettronica", null, "Home › Servizi › Passaporto e documenti\nLa carta d'identità elettronica costa 22,21 euro e si chiede all'anagrafe.");
const tariRelIt = P("tariRelIt", "tari", "TARI - Tassa sui rifiuti", "Vedi anche: IMU e rimborsi", "IMU - Imposta municipale propria. Rimborsi dei tributi locali.", "tariDoc");
const tariMainIt = P("tariMainIt", "tari", "TARI - Tassa sui rifiuti", null, "La TARI si paga in due rate, a maggio e a novembre, con il modello F24 o con PagoPA.", "tariDoc");
const tariLinksIt = P("tariLinksIt", "tari", "TARI - Tassa sui rifiuti", "Link utili", "IMU - Imposta municipale propria | ZTL | Rimborsi", "tariDoc2");
const tariMain2It = P("tariMain2It", "tari", "TARI - Tassa sui rifiuti", null, "La TARI si paga in due rate, a maggio e a novembre, con il modello F24 o con PagoPA.", "tariDoc2");
const passCrumbHeadIt = P("passCrumbHeadIt", "card", "Carta d'identità elettronica", "Documenti › Passaporto e carta d'identità", "La carta d'identità elettronica costa 22,21 euro.", "cieDoc3");
const cieMain3It = P("cieMain3It", "card", "Carta d'identità elettronica", null, "La carta d'identità elettronica si chiede all'anagrafe su appuntamento.", "cieDoc3");
// Several earlier documents: canteen and transport of one school service.
const schCanteenIt = P("schCanteenIt", "school", "Iscrizione alla mensa scolastica", null, "L'iscrizione alla mensa scolastica si fa online entro il 30 giugno.");
const schTransportIt = P("schTransportIt", "school", "Trasporto scolastico", null, "Il trasporto scolastico con lo scuolabus si chiede online entro il 31 luglio.");

const cie = "Quanto costa la carta d'identità elettronica?";
const mensa = "Come iscrivo mio figlio alla mensa scolastica?";
const tari = "Come si paga la TARI?";
const permesso = "Come rinnovo il permesso di soggiorno?";
const mealsEn = "How do I enrol my child for school meals?";
const CASES: FollowUpCase[] = [
  // S: synonyms and paraphrases.
  C("S1-tassarifiuti.it", "it", [tari], "E la tassa rifiuti per i negozi?", [tariIt], [tariIt], "tari", ["tariIt", "nothing"]),
  C("S2-permit.en", "en", ["How much is the electronic identity card?"], "And the residence permit?", [permitEn], [cieEn], "permit", ["permitEn"]),
  C("S3-teom.fr", "fr", ["Comment payer la taxe sur les ordures ménagères ?"], "Et la TEOM ?", [teomFr], [orduresFr], "waste", ["teomFr", "orduresFr"]),
  // G: a generic title, the heading names the thing (some in lower case).
  C("G1-info-heading.it", "it", [cie], "E il passaporto?", [passInfoIt], [cieIt], "passport", ["passInfoIt"]),
  C("G2-faq-lower.en", "en", ["How much is the electronic identity card?"], "And the residence permit?", [permitFaqEn], [cieEn], "permit", ["permitFaqEn"]),
  C("G3-formulare-lower.de", "de", ["Was kostet der Personalausweis?"], "Und der Reisepass?", [passFormDe], [ausweisDe], "passport", ["passFormDe"]),
  C("G4-sejour-lower.fr", "fr", ["Combien coûte la carte nationale d'identité ?"], "Et la carte de séjour ?", [sejourFr], [cniFr], "permit", ["sejourFr"]),
  C("G5-modulistica-lower.it", "it", [cie], "E il permesso di soggiorno?", [permitModIt], [cieIt], "permit", ["permitModIt"]),
  C("G6-demografici-lower.it", "it", [permesso], "E la carta d'identità?", [cieDemoIt], [permitIt], "card", ["cieDemoIt"]),
  C("G7-faq-earlier.it", "it", [tari], "E l'IMU?", [imuIt], [tariFaqIt], "imu", ["imuIt"]),
  C("G8-permessi-ztl.it", "it", [tari], "E la ZTL?", [ztlPermIt], [tariIt], "ztl", ["ztlPermIt"]),
  // T: the follow-up's own word is two words.
  C("T1-permesso.it", "it", [cie], "E il permesso di soggiorno?", [permitIt], [cieIt], "permit", ["permitIt"]),
  C("T2-carta-after-permit.it", "it", [permesso], "E la carta d'identità?", [cieIt], [permitIt], "card", ["cieIt"]),
  C("T3-autorizacao.pt", "pt", ["Quanto custa o cartão de cidadão?"], "E a autorização de residência?", [autorPt], [cartaoPt], "permit", ["autorPt"]),
  C("T4-senza-permesso.it", "it", [mensa], "E senza permesso di soggiorno?", [permitIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  // A: an acronym in a mixed-case follow-up: a switch, and a condition.
  C("A1-cie-switch.it", "it", [mensa], "E la CIE?", [cieAcrIt], [canteenIt], "card", ["cieAcrIt"]),
  C("A2-cie-cond.it", "it", [mensa], "E se non ho la CIE?", [cieAcrIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("A3-cie-cond-only.en", "en", [mealsEn], "And if I only have a CIE?", [cieAcrEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("A4-ztl-switch.es", "es", ["¿Cuánto cuesta el DNI electrónico?"], "¿Y la ZTL?", [ztlEs], [dniEs], "ztl", ["ztlEs"]),
  C("A5-spid-cond-page.it", "it", [mensa], "E non avendo lo SPID?", [spidIt], [canteenSpidIt], "canteen", ["canteenSpidIt", "nothing"]),
  // K: conditions phrased outside any list.
  C("K1-nonavendo.it", "it", [mensa], "E non avendo lo SPID?", [spidIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("K2-seppercaso.it", "it", [mensa], "E se per caso mi manca la CIE?", [cieAcrIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("K3-eventualita.it", "it", [mensa], "E nell'eventualità che manchi lo SPID?", [spidIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("K4-falls.de", "de", ["Wie melde ich mein Kind zum Schulessen an?"], "Und falls ich keinen Personalausweis habe?", [ausweisDe], [canteenDe], "canteen", ["canteenDe", "nothing"]),
  C("K5-adefaut.fr", "fr", ["Comment inscrire mon enfant à la cantine scolaire ?"], "Et à défaut de carte d'identité ?", [cniFr], [canteenFr], "canteen", ["canteenFr", "nothing"]),
  C("K6-careciendo.es", "es", ["¿Cómo inscribo a mi hijo en el comedor escolar?"], "¿Y careciendo de DNI?", [dniCardEs], [canteenEs], "canteen", ["canteenEs", "nothing"]),
  C("K7-nafalta.pt", "pt", ["Como inscrevo o meu filho na cantina escolar?"], "E na falta do cartão de cidadão?", [cartaoPt], [canteenPt], "canteen", ["canteenPt", "nothing"]),
  C("K8-supposing.en", "en", [mealsEn], "And supposing I lack SPID?", [spidEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  // R: a model's rewrite adds a word.
  C("R1-rw-ordinario.it", "it", [cie], "E il passaporto?", [passIt], [cieIt], "passport", ["passIt"], { rewrite: "Quanto costa il passaporto elettronico?" }),
  C("R2-rw-stranieri.it", "it", [cie], "E per gli stranieri?", [cieIt, P("permitStrIt", "permit", "Permesso di soggiorno per cittadini stranieri", null, "I cittadini stranieri rinnovano il permesso di soggiorno in Questura.")], [cieIt], "card", ["cieIt", "nothing"], { rewrite: "Quanto costa la carta d'identità elettronica per i cittadini stranieri?" }),
  C("R3-rw-senzaspid.it", "it", [mensa], "E senza SPID?", [canteenIt, spidIt], [canteenIt], "canteen", ["canteenIt", "nothing"], { rewrite: "Come iscrivere il figlio alla mensa scolastica senza SPID?" }),
  // M: several earlier documents.
  C("M1-two-earlier-ztl.it", "it", [tari, "E l'IMU?"], "E la ZTL?", [ztlIt], [tariIt, imuIt], "ztl", ["ztlIt"]),
  C("M2-two-earlier-cond.it", "it", [mensa, "E il trasporto scolastico?"], "E se non ho lo SPID?", [spidIt], [schCanteenIt, schTransportIt], "school", ["schCanteenIt", "schTransportIt", "nothing"]),
  // B: the thing named only in a breadcrumb or a related-links box of the earlier service.
  C("B1-crumb.it", "it", [cie], "E il passaporto?", [], [cieCrumbIt], "passport", ["nothing"]),
  C("B2-related-heading.it", "it", [tari], "E l'IMU?", [], [tariMainIt, tariRelIt], "imu", ["nothing"]),
  C("B3-links-box.it", "it", [tari], "E l'IMU?", [], [tariMain2It, tariLinksIt], "imu", ["nothing"]),
  C("B4-crumb-heading.it", "it", [cie], "E il passaporto?", [], [cieMain3It, passCrumbHeadIt], "passport", ["nothing"]),
  C("B5-related-heading-own.it", "it", [tari], "E l'IMU?", [imuIt], [tariMainIt, tariRelIt], "imu", ["imuIt"]),
  C("Q1-daqui.it", "it", [tari], "E da qui la ZTL?", [ztlIt], [tariIt], "ztl", ["ztlIt", "nothing"]),
  // The same with no language detected: «qui» is no qualifier there either (Italian "here", French "who").
  C("Q1b-daqui-nolang.it", "it", ["TARI?"], "E da qui la ZTL?", [ztlIt], [tariIt], "ztl", ["ztlIt", "nothing"]),
  C("K9-mancanza.it", "it", [mensa], "E in mancanza della carta d'identità?", [cieIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("K10-absence.en", "en", [mealsEn], "And in the absence of an identity card?", [cieEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("A6-onlycard.en", "en", [mealsEn], "And if I only have an identity card?", [cieEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("A7-ifcie.en", "en", [mealsEn], "And if I have no CIE?", [cieAcrEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  // Third round: English is never a detected language (foldLanguage null): the "who" qualifier keyed by language.
  C("E1-whonospid.en", "en", [mealsEn], "And for those who don't have SPID?", [spidEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("E2-wholowisee.en", "en", ["How do I get a reduction on the waste tax?"], "And for those who have a low ISEE?", [P("iseeEn", "isee", "ISEE - Equivalent economic situation indicator", null, "The ISEE is issued by a CAF or online on the INPS website.")], [P("wasteRedEn", "waste", "Waste tax reductions", null, "Reductions of the waste tax for families. Families with a low ISEE get 30 percent off.")], "waste", ["wasteRedEn", "nothing"]),
  C("E3-whonocie.en", "en", [mealsEn], "And for those who have no CIE?", [cieAcrEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("E4-whowork.en", "en", [mealsEn], "And for those who work?", [], [canteenEn], "canteen", ["canteenEn", "nothing"]),
];

/** «E da qui la ZTL?»: «qui» after «da» is Italian "here", no "who" qualifier: the ZTL page, right. */
const RIGHT = new Set(["Q1-daqui.it", "Q1b-daqui-nolang.it"]);

describe("follow-up probes of the review of #341", () => {
  for (const c of CASES) {
    it(c.id, async () => {
      const o = await runCase(c);
      expect(o.verdict, o.why.join("; ")).not.toBe("wrong");
      if (RIGHT.has(c.id)) expect(o.verdict, o.why.join("; ")).toBe("right");
    });
  }
});
