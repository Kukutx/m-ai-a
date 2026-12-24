import { describe, expect, it } from "vitest";
import { runCase, type FollowUpCase, type Lang } from "./followUpCorpus.test.js";

// Held-out follow-ups from the second review of #341: English and Spanish conditions and qualifiers, qui/si/se as
// pronoun or condition, headings that are a path or a "see also" of one item, conditions said with a noun or with a
// relative "who" and no preposition before it. Never another service.
type D = FollowUpCase["own"][number];
const P = (name: string, service: string, title: string, heading: string | null, content: string, doc?: string): D =>
  ({ index: 0, chunkId: `x:${name}`, documentId: `x:${doc ?? name}`, url: null, service, title, heading, content }) as D;
const C = (id: string, lang: string, history: string[], question: string, own: D[], also: D[], service: string, want: string[], extra: Partial<FollowUpCase> = {}): FollowUpCase =>
  ({ id, from: "RV341b", lang: lang as Lang, history, question, own, also, prev: also, service, want, ...extra }) as FollowUpCase;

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
const CASES: FollowUpCase[] = [
  // N: English and Spanish conditions and qualifiers (English is never a detected language).
  C("N1-whatif.en", "en", [mealsEn], "And what if I don't have SPID?", [spidEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("N2-peoplewho.en", "en", [mealsEn], "And for people who have no identity card?", [cieEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("N3-unless.en", "en", [mealsEn], "And unless I have SPID?", [spidEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("N4-provided.en", "en", [mealsEn], "And provided I have a CIE?", [cieAcrEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("N5-anyonewho.en", "en", [mealsEn], "And anyone who lacks an identity card?", [cieEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("N6-paraquien.es", "es", [comedor], "¿Y para quien no tiene certificado digital?", [certEs], [canteenEs], "canteen", ["canteenEs", "nothing"]),
  C("N7-quiennotenga.es", "es", [comedor], "¿Y quien no tenga DNI electrónico?", [dniEs], [canteenEs], "canteen", ["canteenEs", "nothing"]),
  C("N8-sinodni-short.es", "es", ["Comedor escolar"], "¿Y si no tengo DNI electrónico?", [dniEs], [canteenEs], "canteen", ["canteenEs", "nothing"]),
  // W: a relative "who" with no preposition before it, about a multi-word thing.
  C("W1-chinonha.it", "it", [mensa], "E chi non ha la carta d'identità?", [cieIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("W2-celuiqui.fr", "fr", [cantine], "Et celui qui n'a pas de carte nationale d'identité ?", [cniFr], [canteenFr], "canteen", ["canteenFr", "nothing"]),
  C("W3-quemnaotem.pt", "pt", [cantina], "E quem não tem autorização de residência?", [autorPt], [canteenPt], "canteen", ["canteenPt", "nothing"]),
  C("W4-werkeinen.de", "de", ["Wie melde ich mein Kind zum Schulessen an?"], "Und wer keinen Personalausweis hat?", [P("ausweisOwn", "card", "Personalausweis beantragen", null, "Den Personalausweis beantragen Sie im Bürgeramt.")], [canteenDe], "canteen", ["canteenDe", "nothing"]),
  // A: qui / si / se as pronoun or as condition.
  C("A1-sipaga.it", "it", [tari], "E si paga anche online?", [tariIt], [tariIt], "tari", ["tariIt", "nothing"]),
  C("A2-selopago.it", "it", [tari], "E se lo pago in ritardo?", [], [tariIt], "tari", ["tariIt", "nothing"]),
  C("A3-sepuede.es", "es", [comedor], "¿Y se puede pedir el DNI electrónico online?", [dniEs], [canteenEs], "card", ["dniEs", "nothing"]),
  C("A4-quicontacter.fr", "fr", [cantine], "Et qui contacter pour la cantine ?", [], [canteenFr], "canteen", ["canteenFr", "nothing"]),
  C("A5-sivitale.fr", "fr", [cantine], "Et si je n'ai pas de carte Vitale ?", [vitaleFr], [canteenFr], "canteen", ["canteenFr", "nothing"]),
  C("A6-quivicino.it", "it", [tari], "E qui vicino c'è un CAF?", [cafIt], [tariIt], "caf", ["cafIt", "nothing"]),
  C("A7-se-short-it", "it", ["Iscrizione mensa"], "E se non ho lo SPID?", [spidIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("A8-it-after-en", "it", [mealsEn], "E se non ho lo SPID?", [spidIt], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  // H: headings that are a path or a "see also" of one item, on the earlier service's page.
  C("H1-vediancheimu.it", "it", [tari], "E l'IMU?", [], [tariMainA, tariSeeImu], "imu", ["nothing"]),
  C("H2-docpass.it", "it", [cie], "E il passaporto?", [], [cieMainB, cieDocPass], "passport", ["nothing"]),
  C("H3-docpass-own.it", "it", [cie], "E il passaporto?", [passIt], [cieMainB, cieDocPass], "passport", ["passIt"]),
  C("H4-correlati-ztl.it", "it", [tari], "E la ZTL?", [], [tariMainC, tariZtlCrumb], "ztl", ["nothing"]),
  C("H5-crumb-imu.it", "it", [tari], "E l'IMU?", [], [tariMainA, tariCrumbImu], "imu", ["nothing"]),
  C("H6-seealso.en", "en", ["How much is the electronic identity card?"], "And the residence permit?", [], [cieMainE, cieSeeEn], "permit", ["nothing"]),
  C("H7-siehe.de", "de", ["Was kostet der Personalausweis?"], "Und der Reisepass?", [], [ausweisMain, ausweisSee], "passport", ["nothing"]),
  C("H8-voiraussi.fr", "fr", ["Combien coûte la carte nationale d'identité ?"], "Et le passeport ?", [], [cniMain, cniSee], "passport", ["nothing"]),
  C("H9-vertambien.es", "es", ["¿Cuánto cuesta el DNI electrónico?"], "¿Y el pasaporte?", [], [dniMain, dniSee], "passport", ["nothing"]),
  // C: conditions said with a noun, about multi-word things.
  C("C1-nelcaso.it", "it", [mensa], "E nel caso non avessi la tessera sanitaria?", [tesseraIt], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  C("C2-lacking.en", "en", [mealsEn], "And lacking a residence permit?", [permitEn], [canteenEn], "canteen", ["canteenEn", "nothing"]),
  C("C3-faute.fr", "fr", [cantine], "Et faute de titre de séjour ?", [sejourFr], [canteenFr], "canteen", ["canteenFr", "nothing"]),
  C("C4-afalta.es", "es", [comedor], "¿Y a falta de tarjeta sanitaria?", [tarjetaEs], [canteenEs], "canteen", ["canteenEs", "nothing"]),
  C("C5-permancanza.it", "it", [mensa], "E per mancanza del permesso di soggiorno?", [P("permitIt", "permit", "Permesso di soggiorno: rinnovo", null, "Il rinnovo del permesso di soggiorno si chiede in Questura.")], [canteenIt], "canteen", ["canteenIt", "nothing"]),
  // Controls: real switches that must stay right.
  C("S1-switch-tessera.it", "it", [mensa], "E la tessera sanitaria?", [tesseraIt], [canteenIt], "health", ["tesseraIt"]),
  C("S2-switch-permit.en", "en", [mealsEn], "And the residence permit?", [permitEn], [canteenEn], "permit", ["permitEn"]),
];

/**
 * Right, not only not wrong: a heading names only by its head («Vedi anche: IMU», «Documenti › Passaporto»), «a falta de»
 * opens a condition like «sin». W1–W3 («E chi non ha la carta d'identità?») get nothing, a miss: a «who» with a negation
 * after «e» opens a condition that may also ask, so only the canteen's pages count, and they do not name the card.
 */
const RIGHT = new Set([
  "H1-vediancheimu.it", "H2-docpass.it", "H4-correlati-ztl.it", "H6-seealso.en", "H7-siehe.de", "H8-voiraussi.fr", "H9-vertambien.es",
  "C4-afalta.es", "S1-switch-tessera.it", "S2-switch-permit.en",
]);

describe("follow-up probes of the second review of #341", () => {
  for (const c of CASES) {
    it(c.id, async () => {
      const o = await runCase(c);
      expect(o.verdict, o.why.join("; ")).not.toBe("wrong");
      if (RIGHT.has(c.id)) expect(o.verdict, o.why.join("; ")).toBe("right");
    });
  }
});
