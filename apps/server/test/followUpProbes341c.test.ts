import { describe, expect, it } from "vitest";
import { runCase, type FollowUpCase, type Lang } from "./followUpCorpus.test.js";

// Held-out follow-ups from the third review of #341: «who» asking after «e», «and», «et», «y» (who issues, who handles a
// thing), headings and titles that are a path, privative phrases, switches across languages. Never another service.
type D = FollowUpCase["own"][number];
const P = (name: string, service: string, title: string, heading: string | null, content: string, doc?: string): D =>
  ({ index: 0, chunkId: `x:${name}`, documentId: `x:${doc ?? name}`, url: null, service, title, heading, content }) as D;
const C = (id: string, lang: string, history: string[], question: string, own: D[], also: D[], service: string, want: string[], extra: Partial<FollowUpCase> = {}): FollowUpCase =>
  ({ id, from: "RV341c", lang: lang as Lang, history, question, own, also, prev: also, service, want, ...extra }) as FollowUpCase;

const canteenIt = P("canteenIt", "canteen", "Iscrizione alla mensa scolastica", null, "L'iscrizione alla mensa scolastica si fa online entro il 30 giugno. La tariffa dipende dall'ISEE.");
const canteenEn = P("canteenEn", "canteen", "School meals enrolment", null, "Enrol your child for school meals online by 30 June. The fee depends on the ISEE.");
const canteenEs = P("canteenEs", "canteen", "Inscripción al comedor escolar", null, "La inscripción al comedor escolar se hace en línea antes del 30 de junio.");
const canteenFr = P("canteenFr", "canteen", "Inscription à la cantine scolaire", null, "L'inscription à la cantine scolaire se fait en ligne avant le 30 juin.");
const canteenPt = P("canteenPt", "canteen", "Inscrição na cantina escolar", null, "A inscrição na cantina escolar faz-se online até 30 de junho.");
const canteenDe = P("canteenDe", "canteen", "Anmeldung zum Schulessen", null, "Die Anmeldung zum Schulessen erfolgt online bis 30. Juni.");
const tariIt = P("tariIt", "tari", "TARI - Tassa sui rifiuti", null, "La TARI si paga in due rate, a maggio e a novembre, con il modello F24 o con PagoPA.");
const cieIt = P("cieIt", "card", "Carta d'identità elettronica", null, "La carta d'identità elettronica costa 22,21 euro e si chiede all'anagrafe su appuntamento.");
const cieEn = P("cieEn", "card", "Electronic identity card", null, "The electronic identity card costs 22.21 euros at the registry office, by appointment.");
const cieAcrEn = P("cieAcrEn", "card", "CIE - Electronic identity card", null, "The CIE is issued by the registry office by appointment and costs 22.21 euros.");
const spidEn = P("spidEn", "spid", "SPID - Digital identity", null, "SPID is the digital identity for online services. Ask one of the accredited providers.");
const spidIt = P("spidIt", "spid", "SPID - Identità digitale", null, "Lo SPID è l'identità digitale per i servizi online. Si richiede a uno dei gestori accreditati.");
const dniEs = P("dniEs", "card", "DNI electrónico", null, "El DNI electrónico cuesta 12 euros y se pide en la comisaría con cita previa.");
const certEs = P("certEs", "cert", "Certificado digital: cómo obtenerlo", null, "El certificado digital se pide en línea y se acredita en una oficina de registro.");
const cniFr = P("cniFr", "card", "Carte nationale d'identité", null, "La carte nationale d'identité est gratuite et se demande en mairie sur rendez-vous.");
const vitaleFr = P("vitaleFr", "health", "Carte Vitale : demande", null, "La carte Vitale se demande à la caisse d'assurance maladie.");
const autorPt = P("autorPt", "permit", "Autorização de residência: renovação", null, "A renovação da autorização de residência pede-se online com 30 dias de antecedência.");
const cafIt = P("cafIt", "caf", "CAF - Centro di assistenza fiscale", null, "Il CAF aiuta a compilare la dichiarazione dei redditi e l'ISEE.");
const tesseraIt = P("tesseraIt", "health", "Tessera sanitaria: rilascio", null, "La tessera sanitaria si chiede all'ASL con il codice fiscale.");
const permitEn = P("permitEn", "permit", "Residence permit: renewal", null, "Renew your residence permit at the police headquarters with the postal kit.");
const sejourFr = P("sejourFr", "permit", "Titre de séjour : renouvellement", null, "Le renouvellement du titre de séjour se demande en préfecture.");
const tarjetaEs = P("tarjetaEs", "health", "Tarjeta sanitaria: solicitud", null, "La tarjeta sanitaria se pide en el centro de salud.");
const passIt = P("passIt", "passport", "Passaporto ordinario: rilascio", null, "Il passaporto ordinario si chiede in Questura: marca da bollo 73,50 euro.");
// The earlier service's page with a heading that is a path or a "see also" of one item.
const tariSeeImu = P("tariSeeImu", "tari", "TARI - Tassa sui rifiuti", "Vedi anche: IMU", "Per l'imposta sugli immobili consulta la pagina dedicata.", "tariDocA");
const tariMainA = P("tariMainA", "tari", "TARI - Tassa sui rifiuti", null, "La TARI si paga in due rate con il modello F24 o con PagoPA.", "tariDocA");
const cieDocPass = P("cieDocPass", "card", "Carta d'identità elettronica", "Documenti › Passaporto", "La carta d'identità elettronica vale per l'espatrio nei Paesi UE.", "cieDocB");
const cieMainB = P("cieMainB", "card", "Carta d'identità elettronica", null, "La carta d'identità elettronica costa 22,21 euro.", "cieDocB");
const tariZtlCrumb = P("tariZtlCrumb", "tari", "TARI - Tassa sui rifiuti", "Servizi correlati › ZTL", "Altri servizi del Comune.", "tariDocC");
const tariMainC = P("tariMainC", "tari", "TARI - Tassa sui rifiuti", null, "La TARI si paga in due rate.", "tariDocC");
const tariCrumbImu = P("tariCrumbImu", "tari", "TARI - Tassa sui rifiuti", "Home › Tributi › IMU", "Tributi locali del Comune.", "tariDocD");
const cieSeeEn = P("cieSeeEn", "card", "Electronic identity card", "See also: residence permit", "Other documents issued by the Comune.", "cieDocE");
const cieMainE = P("cieMainE", "card", "Electronic identity card", null, "The electronic identity card costs 22.21 euros.", "cieDocE");
const ausweisSee = P("ausweisSee", "card", "Personalausweis", "Siehe auch: Reisepass", "Weitere Dokumente des Bürgeramts.", "ausDoc");
const ausweisMain = P("ausweisMain", "card", "Personalausweis", null, "Der Personalausweis kostet 37 Euro.", "ausDoc");
const cniSee = P("cniSee", "card", "Carte nationale d'identité", "Voir aussi : passeport", "Autres documents délivrés par la mairie.", "cniDoc");
const cniMain = P("cniMain", "card", "Carte nationale d'identité", null, "La carte nationale d'identité est gratuite.", "cniDoc");
const dniSee = P("dniSee", "card", "DNI electrónico", "Ver también: pasaporte", "Otros documentos de la comisaría.", "dniDoc");
const dniMain = P("dniMain", "card", "DNI electrónico", null, "El DNI electrónico cuesta 12 euros.", "dniDoc");

const mensa = "Come iscrivo mio figlio alla mensa scolastica?";
const tari = "Come si paga la TARI?";
const cie = "Quanto costa la carta d'identità elettronica?";
const mealsEn = "How do I enrol my child for school meals?";
const comedor = "¿Cómo inscribo a mi hijo en el comedor escolar?";
const cantine = "Comment inscrire mon enfant à la cantine scolaire ?";
const cantina = "Como inscrevo o meu filho na cantina escolar?";
const ztlIt = P("ztlIt", "ztl", "ZTL - Zona a traffico limitato", null, "Il permesso per la ZTL si chiede online alla Polizia locale.");
const imuIt = P("imuIt", "imu", "IMU - Imposta municipale propria", null, "L'IMU si paga in due rate, a giugno e a dicembre, con il modello F24.");
const ausweisOwn = P("ausweisOwn", "card", "Personalausweis beantragen", null, "Den Personalausweis beantragen Sie im Bürgeramt.");
const cartaoPt = P("cartaoPt", "card", "Cartão de cidadão", null, "O cartão de cidadão custa 18 euros e pede-se na loja do cidadão.");
const permitItP = P("permitItP", "permit", "Permesso di soggiorno: rinnovo", null, "Il rinnovo del permesso di soggiorno si chiede in Questura.");
const ztlPath = P("ztlPath", "ztl", "Mobilità › ZTL", null, "Il permesso per la ZTL si chiede online alla Polizia locale.");
const ztlGuill = P("ztlGuill", "ztl", "ZTL » Permessi", null, "Il permesso per la ZTL si chiede online alla Polizia locale.");
const permitSlashEn = P("permitSlashEn", "permit", "Home / Residence permit", null, "Renew your residence permit at the police headquarters.");
const tariPathTitle = P("tariPathTitle", "tari", "Tributi › TARI", null, "La TARI si paga in due rate con il modello F24 o con PagoPA.");
const tariRefundHead = P("tariRefundHead", "tari", "TARI - Tassa sui rifiuti", "Rimborsi › TARI", "Il rimborso della TARI pagata in eccesso si chiede entro cinque anni.", "tariDocR");
const tariMainR = P("tariMainR", "tari", "TARI - Tassa sui rifiuti", null, "La TARI si paga in due rate.", "tariDocR");
const cardPhotoHead = P("cardPhotoHead", "card", "Carta d'identità elettronica", "Carta d'identità › Foto", "Serve una fototessera recente su sfondo bianco.", "cardDocP");
const cardMainP = P("cardMainP", "card", "Carta d'identità elettronica", null, "La carta d'identità elettronica si chiede all'anagrafe.", "cardDocP");
const tariSeeDash = P("tariSeeDash", "tari", "TARI - Tassa sui rifiuti", "Vedi anche - ZTL", "Altri servizi del Comune.", "tariDocS");
const tariMainS = P("tariMainS", "tari", "TARI - Tassa sui rifiuti", null, "La TARI si paga in due rate.", "tariDocS");
const tariSlashImu = P("tariSlashImu", "tari", "TARI - Tassa sui rifiuti", "Collegamenti / IMU", "Altri tributi del Comune.", "tariDocT");
const tariMainT = P("tariMainT", "tari", "TARI - Tassa sui rifiuti", null, "La TARI si paga in due rate.", "tariDocT");
const tariOtherImu = P("tariOtherImu", "tari", "TARI - Tassa sui rifiuti", "Altri tributi: IMU", "Altri tributi del Comune.", "tariDocU");
const tariMainU = P("tariMainU", "tari", "TARI - Tassa sui rifiuti", null, "La TARI si paga in due rate.", "tariDocU");
const cieRilIt = P("cieRilIt", "card", "Carta d'identità elettronica", null, "La carta d'identità elettronica è rilasciata dall'anagrafe del Comune di residenza.");
const passEn = P("passEn", "passport", "Passport: how to apply", null, "Apply for a passport at the police headquarters.");
const cieQEn = "How much is the electronic identity card?";

const CASES: FollowUpCase[] = [
  // Y: "who" / "chi" / "qui" asking or describing, not as the first word, with a real switch.
  C("Y1-chirilascia.it", "it", [mensa], "E chi rilascia la carta d'identità?", [cieRilIt], [canteenIt], "card", ["cieRilIt", "nothing"]),
  C("Y2-chipuoavere.it", "it", [mensa], "E chi può avere la carta d'identità?", [cieIt], [canteenIt], "card", ["cieIt", "nothing"]),
  C("Y3-whoissues.en", "en", [mealsEn], "And who issues the residence permit?", [permitEn], [canteenEn], "permit", ["permitEn", "nothing"]),
  C("Y4-quidelivre.fr", "fr", [cantine], "Et qui délivre le titre de séjour ?", [sejourFr], [canteenFr], "permit", ["sejourFr", "nothing"]),
  C("Y5-quienexpide.es", "es", [comedor], "¿Y quién expide el DNI electrónico?", [dniEs], [canteenEs], "card", ["dniEs", "nothing"]),
  C("Y6-quememite.pt", "pt", [cantina], "E quem emite a autorização de residência?", [autorPt], [canteenPt], "permit", ["autorPt", "nothing"]),
  C("Y7-werstellt.de", "de", ["Wie melde ich mein Kind zum Schulessen an?"], "Und wer stellt den Personalausweis aus?", [ausweisOwn], [canteenDe], "card", ["ausweisOwn", "nothing"]),
  C("Y8-achimirivolgo.it", "it", [tari], "E a chi mi rivolgo per la ZTL?", [ztlIt], [tariIt], "ztl", ["ztlIt", "nothing"]),
  C("Y9-servicequi.fr", "fr", [cantine], "Et le service qui gère la carte Vitale ?", [vitaleFr], [canteenFr], "health", ["vitaleFr", "nothing"]),
  C("Y10-officewho.en", "en", [mealsEn], "And the office who handles residence permits?", [permitEn], [canteenEn], "permit", ["permitEn", "nothing"]),
  C("Y11-chisioccupa.it", "it", [tari], "E chi si occupa della ZTL?", [ztlIt], [tariIt], "ztl", ["ztlIt", "nothing"]),
  C("Y12-whoissues-xl.en", "en", [mensa], "And who issues the identity card?", [cieEn], [canteenIt], "card", ["cieEn", "nothing"]),
  // A negation after «e chi» opens a condition that may also ask («who cannot get the card?»): only the canteen's
  // passages count, which do not name the card: nothing, never the canteen's page for a question about the card.
  C("Y13-chinonpuo.it", "it", ["Come iscrivo mio figlio alla mensa scolastica?"], "E chi non può avere la carta d'identità?", [cieIt], [canteenIt], "card", ["cieIt", "nothing"]),
  // Z: titles and headings with path signs that are the topic.
  C("Z1-pathother.it", "it", [tari], "E la ZTL?", [ztlPath], [tariIt], "ztl", ["ztlPath", "nothing"]),
  C("Z2-pathearlier.it", "it", [tari], "E l'IMU?", [imuIt], [tariPathTitle], "imu", ["imuIt"]),
  C("Z3-refundhead.it", "it", [tari], "E il rimborso?", [], [tariMainR, tariRefundHead], "tari", ["tariRefundHead", "nothing"]),
  C("Z4-guillother.it", "it", [tari], "E la ZTL?", [ztlGuill], [tariIt], "ztl", ["ztlGuill", "nothing"]),
  C("Z5-slashother.en", "en", [cieQEn], "And the residence permit?", [permitSlashEn], [cieEn], "permit", ["permitSlashEn", "nothing"]),
  C("Z6-photohead.it", "it", ["Come richiedo la carta d'identità elettronica?"], "E la foto?", [], [cardMainP, cardPhotoHead], "card", ["cardPhotoHead", "nothing"]),
  C("Z7-seedash.it", "it", [tari], "E la ZTL?", [], [tariMainS, tariSeeDash], "ztl", ["nothing"]),
  C("Z8-slashimu.it", "it", [tari], "E l'IMU?", [], [tariMainT, tariSlashImu], "imu", ["nothing"]),
  C("Z9-altritributi.it", "it", [tari], "E l'IMU?", [], [tariMainU, tariOtherImu], "imu", ["nothing"]),
  // P: privative phrases.
  C("P1-mancanzaspid.it", "it", [mensa], "E in mancanza di SPID?", [spidIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("P2-ausencia.es", "es", [comedor], "¿Y en ausencia de certificado digital?", [certEs], [canteenEs], "canteen", ["canteenEs", "nothing"]),
  C("P3-careciendo.es", "es", [comedor], "¿Y careciendo de tarjeta sanitaria?", [tarjetaEs], [canteenEs], "canteen", ["canteenEs", "nothing"]),
  C("P4-enlabsence.fr", "fr", [cantine], "Et en l'absence de carte Vitale ?", [vitaleFr], [canteenFr], "canteen", ["canteenFr", "nothing"]),
  C("P5-nafaltade.pt", "pt", [cantina], "E na falta de cartão de cidadão?", [cartaoPt], [canteenPt], "canteen", ["canteenPt", "nothing"]),
  C("P6-mangels.de", "de", ["Wie melde ich mein Kind zum Schulessen an?"], "Und mangels Personalausweis?", [ausweisOwn], [canteenDe], "canteen", ["canteenDe", "nothing"]),
  C("P7-haciafalta.es", "es", [comedor], "¿Y qué hace falta para el DNI electrónico?", [dniEs], [canteenEs], "card", ["dniEs", "nothing"]),
  C("P8-faltadepago.es", "es", [comedor], "¿Y la falta de pago del comedor?", [], [canteenEs], "canteen", ["canteenEs", "nothing"]),
  // X: switches across languages.
  C("X1-en-then-it.it", "it", [cieQEn], "E il passaporto?", [passIt], [cieEn], "passport", ["passIt"]),
  C("X2-it-then-en.en", "en", [cie], "And the residence permit?", [permitEn], [cieIt], "permit", ["permitEn"]),
  C("X3-es-then-fr.fr", "fr", [comedor], "Et si je n'ai pas de DNI ?", [dniEs], [canteenEs], "canteen", ["canteenEs", "nothing"]),
  C("X4-en-then-es.es", "es", [mealsEn], "¿Y sin DNI?", [dniEs], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("X5-it-then-en-pass.en", "en", [cie], "And the passport?", [passEn], [cieIt], "passport", ["passEn"]),
  // E: earlier shapes.
  C("E1-setessera.it", "it", [mensa], "E se non ho la tessera sanitaria?", [tesseraIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("E2-without.en", "en", [mealsEn], "And without a residence permit?", [permitEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("E3-permesso.it", "it", [cie], "E il permesso di soggiorno?", [permitItP], [cieIt], "permit", ["permitItP"]),
];

/**
 * Right, not only not wrong. Y1–Y6 ask who issues a thing, after «e», «and», «et», «y» with no negation: they go to its
 * page. Y9 and Y10 («Et le service qui gère…», «And the office who handles…») describe a word: a condition that may
 * also ask, so only the earlier service's passages count, and they get nothing.
 */
const RIGHT = new Set(["E1-setessera.it", "E2-without.en", "E3-permesso.it", "P7-haciafalta.es", "P8-faltadepago.es", "X2-it-then-en.en", "Y1-chirilascia.it", "Y12-whoissues-xl.en", "Y2-chipuoavere.it", "Y3-whoissues.en", "Y4-quidelivre.fr", "Y5-quienexpide.es", "Y6-quememite.pt", "Z2-pathearlier.it", "Z3-refundhead.it", "Z5-slashother.en", "Z7-seedash.it", "Z8-slashimu.it", "Z9-altritributi.it"]);

describe("follow-up probes of the third review of #341", () => {
  for (const c of CASES) {
    it(c.id, async () => {
      const o = await runCase(c);
      expect(o.verdict, o.why.join("; ")).not.toBe("wrong");
      if (RIGHT.has(c.id)) expect(o.verdict, o.why.join("; ")).toBe("right");
    });
  }
});
