import { describe, expect, it } from "vitest";
import { runCase, type FollowUpCase, type Lang } from "./followUpCorpus.test.js";

// Held-out follow-ups from the fourth review of #341, and long titles. Never another service. Each group keeps one rule
// or one entry of a word table: without it a case below changes.
type D = FollowUpCase["own"][number];
const P = (name: string, service: string, title: string, content: string): D =>
  ({ index: 0, chunkId: `x:${name}`, documentId: `x:${name}`, url: null, service, title, heading: null, content }) as D;
const C = (id: string, lang: Lang, history: string, question: string, own: D[], also: D[], service: string, want: string[]): FollowUpCase =>
  ({ id: `${id}.${lang}`, from: "RV341d", lang, history: [history], question, own, also, prev: also, service, want }) as FollowUpCase;

const canteen: Record<Lang, D> = {
  it: P("canteenIt", "canteen", "Iscrizione alla mensa scolastica", "L'iscrizione alla mensa scolastica si fa online entro il 30 giugno."),
  en: P("canteenEn", "canteen", "School meals enrolment", "Enrol your child for school meals online by 30 June."),
  de: P("canteenDe", "canteen", "Anmeldung zum Schulessen", "Die Anmeldung zum Schulessen erfolgt online bis 30. Juni."),
  es: P("canteenEs", "canteen", "Inscripción al comedor escolar", "La inscripción al comedor escolar se hace en línea antes del 30 de junio."),
  fr: P("canteenFr", "canteen", "Inscription à la cantine scolaire", "L'inscription à la cantine scolaire se fait en ligne avant le 30 juin."),
};
const enrol: Record<Lang, string> = {
  it: "Come iscrivo mio figlio alla mensa scolastica?",
  en: "How do I enrol my child for school meals?",
  de: "Wie melde ich mein Kind zum Schulessen an?",
  es: "¿Cómo inscribo a mi hijo en el comedor escolar?",
  fr: "Comment inscrire mon enfant à la cantine scolaire ?",
};
const cardIt = P("cardIt", "card", "Carta d'identità elettronica", "La carta d'identità elettronica costa 22,21 euro e si chiede all'anagrafe.");
const cardEn = P("cardEn", "card", "Electronic identity card", "The electronic identity card costs 22.21 euros at the registry office.");
const cardEs = P("cardEs", "card", "DNI electrónico", "El DNI electrónico cuesta 12 euros y se pide en la comisaría.");
const cardFr = P("cardFr", "card", "Carte nationale d'identité", "La carte nationale d'identité est gratuite et se demande en mairie.");
const tari = P("tari", "tari", "TARI - Tassa sui rifiuti", "La TARI si paga in due rate, a maggio e a novembre.");
const registry = P("registry", "registry", "Ufficio Anagrafe - Meldeamt", "L'Ufficio Anagrafe è aperto il lunedì dalle 8:30 alle 12:30 e il martedì dalle 14 alle 17. Meldeamt Montag Dienstag.");
/** Long titles: a permit for an area, a grant for books, and one that has the asked words only in passing. */
const area: Record<Lang, D> = {
  it: P("areaIt", "area", "Richiedere permesso di accesso ad area ZTL", "Il permesso di accesso alla ZTL si chiede online alla Polizia locale."),
  en: P("areaEn", "area", "Apply for a permit to drive and park in the old town centre", "The permit for the old town is requested online from the local police."),
  de: P("areaDe", "area", "Antrag auf Genehmigung zur Einfahrt und zum Parken in der Altstadt", "Die Genehmigung für die Altstadt wird online bei der Ortspolizei beantragt."),
  es: P("areaEs", "area", "Solicitud de permiso de acceso y estacionamiento en el casco histórico", "El permiso para el casco histórico se pide en línea a la policía local."),
  fr: P("areaFr", "area", "Demande de permis d'accès et de stationnement au centre ancien", "Le permis pour le centre ancien se demande en ligne à la police municipale."),
};
const booksIt = P("booksIt", "books", "Richiesta contributo comunale per l'acquisto dei libri scolastici", "Il contributo per i libri si chiede online entro il 31 ottobre.");
const sportIt = P("sportIt", "sport", "Certificato medico per attività sportiva", "Il certificato medico per l'attività sportiva si chiede al pediatra.");
const lossIt = P("lossIt", "loss", "Denuncia di furto o smarrimento di carta d'identità", "La denuncia si presenta alle forze dell'ordine.");
const refundIt = P("refundIt", "tari", "Richiesta di rimborso o compensazione della TARI", "Il rimborso della TARI pagata due volte si chiede all'ufficio tributi.");
const weddingIt = P("weddingIt", "wedding", "Richiedere una pubblicazione di matrimonio", "La pubblicazione di matrimonio si chiede allo stato civile.");

const RIGHT: FollowUpCase[] = [
  // «Who» asks when the negation belongs to a condition, a question or a sentence of its own.
  C("who-pays-if-not", "it", "Quanto costa la carta d'identità elettronica?", "E chi deve pagare la TARI se non è residente?", [tari], [cardIt], "tari", ["tari"]),
  C("who-pays-and-who-not", "it", enrol.it, "E chi paga la TARI e chi non la paga?", [tari], [canteen.it], "tari", ["tari"]),
  C("who-pays-when-not", "it", enrol.it, "E chi paga la TARI quando non si è residenti?", [tari], [canteen.it], "tari", ["tari"]),
  // A verb with its pronoun names nothing, inside a condition too.
  C("who-cannot-request-it", "es", enrol.es, "¿Y quién no puede pedirla?", [], [canteen.es], "canteen", ["canteenEs"]),
  // A privative phrase opens the condition itself: the earlier service answers.
  C("who-is-without", "es", enrol.es, "¿Y quién tiene falta de DNI electrónico?", [cardEs], [canteen.es], "canteen", ["canteenEs"]),
  // A title in two languages names the office by either part.
  C("title-in-two-languages", "de", "Wann ist das Meldeamt am Montag geöffnet?", "Und am Dienstag, wann ist das Meldeamt geöffnet?", [registry], [registry], "registry", ["registry"]),
  // A long title is about two things the follow-up names, one in its head and one in its last noun phrase, when they are
  // half of its own words at least.
  C("long-title", "it", enrol.it, "E il permesso ZTL?", [area.it], [canteen.it], "area", ["areaIt"]),
  C("long-title", "de", enrol.de, "Und die Genehmigung für die Altstadt?", [area.de], [canteen.de], "area", ["areaDe"]),
  C("long-title", "en", enrol.en, "And the library card?", [P("loanEn", "loan", "Request a card for loans at the library", "The card is requested at the desk.")], [canteen.en], "loan", ["loanEn"]),
  C("long-title-books", "it", enrol.it, "E il contributo per i libri?", [booksIt], [canteen.it], "books", ["booksIt"]),
  C("long-title-request", "it", enrol.it, "E la tessera della biblioteca?", [P("loanIt", "loan", "Richiesta tessera per il prestito della biblioteca", "La tessera si chiede al banco.")], [canteen.it], "loan", ["loanIt"]),
];
const other = (title: string) => P("other", "other", title, `${title}.`);
/** Titles of another matter that hold the asked words at both ends. */
const OTHER_MATTERS: [lang: "it" | "en", title: string, question: string][] = [
  ["it", "Certificato medico per attività sportive a scuola", "E il certificato per la scuola?"],
  ["it", "Contributo per ristrutturare edifici usati come scuola", "E il contributo per la scuola?"],
  ["it", "Certificato di agibilità per locali con mensa", "E il certificato per la mensa?"],
  ["it", "Permesso di pesca agevolato nel lago per residenti e per il cane", "E il permesso per il cane?"],
  ["it", "Bando per la gestione del bar presso la piscina", "E il bar della piscina?"],
  ["it", "Elenco dei libri vietati ai minori della biblioteca", "E i libri della biblioteca?"],
  ["it", "Tessera sconto cinema per soci della biblioteca", "E la tessera della biblioteca?"],
  ["it", "Denuncia di furto di bicicletta, monopattino o tessera", "E la denuncia della tessera?"],
  ["en", "Medical certificate for sports clubs that train at school", "And the certificate for the school?"],
  ["en", "Permit to film a commercial inside the library", "And the permit for the library?"],
];
/** Nothing: a page of another service would answer with confidence what was asked about the earlier one. */
const NOTHING: FollowUpCase[] = [
  // A negated or privative «who» is a condition on the earlier request, never a switch to the page of what is lacking.
  C("who-does-not-have", "en", enrol.en, "And who doesn't have an identity card?", [cardEn], [canteen.en], "canteen", ["nothing"]),
  C("who-lacks", "en", enrol.en, "And who lacks an identity card?", [cardEn], [canteen.en], "canteen", ["nothing"]),
  C("who-no-longer-has", "fr", enrol.fr, "Et qui n'a plus sa carte d'identité ?", [cardFr], [canteen.fr], "canteen", ["nothing"]),
  // Long titles with the words only in passing, or with only one the follow-up names.
  C("long-title-in-passing", "it", enrol.it, "E il certificato medico?", [sportIt], [canteen.it], "canteen", ["nothing"]),
  C("long-title-other-head", "it", enrol.it, "E la carta d'identità?", [lossIt], [canteen.it], "card", ["nothing"]),
  C("long-title-one-word", "it", enrol.it, "E il rimborso?", [refundIt], [canteen.it], "canteen", ["nothing"]),
  C("long-title-one-word-last", "it", enrol.it, "E il matrimonio?", [weddingIt], [canteen.it], "wedding", ["nothing"]),
  C("long-title-one-phrase", "it", enrol.it, "E il certificato medico?", [other("Certificato medico attività agonistica")], [canteen.it], "canteen", ["nothing"]),
  C("long-title-without-a-word", "it", enrol.it, "E il permesso di pesca nel lago?", [{ ...other("Permesso di transito delle automobili sul lago"), heading: "Pesca" }], [canteen.it], "canteen", ["nothing"]),
  C("long-title-last-phrase-only", "it", enrol.it, "E il certificato medico?", [other("Denuncia di smarrimento del certificato medico")], [canteen.it], "canteen", ["nothing"]),
  // More words of its own than were asked: it may be about another matter, also when it is the right page.
  C("long-title-mostly-other", "en", enrol.en, "And the permit for the old town?", [area.en], [canteen.en], "area", ["nothing"]),
  C("long-title-mostly-other", "es", enrol.es, "¿Y el permiso para el casco?", [area.es], [canteen.es], "area", ["nothing"]),
  C("long-title-mostly-other", "fr", enrol.fr, "Et le permis pour le centre ?", [area.fr], [canteen.fr], "area", ["nothing"]),
  ...OTHER_MATTERS.map(([lang, title, question], i) => C(`long-title-other-matter-${i}`, lang, enrol[lang], question, [other(title)], [canteen[lang]], "canteen", ["nothing"])),
];

describe("follow-up probes of the fourth review of #341, and long titles", () => {
  for (const c of [...RIGHT, ...NOTHING]) {
    it(`${c.id}: ${c.question}`, async () => {
      const o = await runCase(c);
      expect(o.verdict, o.why.join("; ")).toBe("right");
      if (NOTHING.includes(c)) expect([o.q25, o.model]).toEqual([[], []]);
    });
  }
});
