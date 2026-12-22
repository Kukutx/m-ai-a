/**
 * Requests for a person and the group that should get them, for the automatic choice by topic (1.0.56, inbox/teamFit.ts):
 * an Italian public body and an English company, with topics as an administrator would write them, some groups with only a
 * sentence and one with only its name. Written before the matching, so they judge it: `team`, the right group; null, no
 * group clearly fits and the visitor is asked. `asks`: the newest message asks for the person (a run); else the visitor
 * pressed the person button after these messages. Made up: no real visitor's words.
 */
export interface Group {
  id: string;
  name: string;
  description: string;
  topics: string[];
}
export interface Request {
  /** What the visitor wrote, oldest first. */
  said: string[];
  asks: boolean;
  team: string | null;
}

const g = (id: string, name: string, description = "", topics: string[] = []): Group => ({ id, name, description, topics });
const asks = (team: string | null, ...said: string[]): Request => ({ said, asks: true, team });
const button = (team: string | null, ...said: string[]): Request => ({ said, asks: false, team });

export const OFFICES: Group[] = [
  g("anagrafe", "Anagrafe", "Documenti d'identità, certificati e residenza", ["carta d'identità", "residenza", "certificato anagrafico", "stato di famiglia", "cambio di indirizzo"]),
  g("civile", "Stato civile", "Nascite, matrimoni, cittadinanza", ["atto di nascita", "matrimonio", "separazione e divorzio", "cittadinanza"]),
  g("tributi", "Ufficio Tributi", "Tasse e imposte comunali", ["TARI", "IMU", "canone unico", "avviso di accertamento"]),
  g("edilizia", "Edilizia privata", "Pratiche edilizie e urbanistica", ["permesso di costruire", "CILA", "SCIA", "agibilità", "edilizia"]),
  g("sociali", "Servizi sociali", "Contributi economici e aiuto a famiglie, anziani e persone con disabilità"),
  g("scuola", "Scuola", "Servizi per chi va a scuola", ["mensa scolastica", "scuolabus", "asilo nido"]),
  g("polizia", "Polizia locale", "Viabilità, sosta e controlli", ["multe", "ZTL", "passo carrabile", "contrassegno disabili"]),
  g("ambiente", "Ambiente", "Raccolta differenziata e centro di raccolta"),
  g("turismo", "Turismo e cultura"),
];

export const ITALIAN: Request[] = [
  asks("anagrafe", "Vorrei parlare con qualcuno per la carta d'identità"),
  asks("anagrafe", "Ho perso la carta di identità, posso parlare con un operatore?"),
  asks("anagrafe", "la mia CARTA D IDENTITA è scaduta mi serve una persona"),
  asks("anagrafe", "Devo rinnovare la carta d’identità elettronica di mio figlio, chi mi risponde?"),
  asks("anagrafe", "Passami l'ufficio anagrafe"),
  asks("anagrafe", "Come si fa il cambio di residenza?", "Voglio parlare con una persona"),
  asks("tributi", "Quanto costa la TARI per due persone? Vorrei un operatore"),
  asks("tributi", "devo pagare l'imu ma il modulo non funziona, posso parlare con qualcuno"),
  asks("tributi", "Ho ricevuto un avviso di accertamento e non capisco, voglio un operatore"),
  asks("tributi", "Vorrei parlare con l'ufficio tributi"),
  asks("polizia", "Ho preso una multa e vorrei fare ricorso, con chi parlo?"),
  asks("polizia", "Mi serve il permesso per la ZTL, un operatore per favore"),
  asks("polizia", "Devo chiedere un passo carrabile, con chi posso parlare?"),
  asks("scuola", "Mio figlio prende lo scuolabus: a chi posso scrivere?"),
  asks("scuola", "Informazioni sulla mensa della scuola: vorrei una persona"),
  asks("scuola", "Iscrizione all'asilo nido, posso parlare con un operatore?"),
  asks("edilizia", "Devo presentare una CILA, vorrei un tecnico"),
  asks("edilizia", "permesso di costruire per una tettoia: voglio parlare con qualcuno"),
  asks("edilizia", "Certificato di agibilità della mia casa, con chi posso parlare?"),
  asks("edilizia", "Vorrei sapere a che punto è la mia pratica edilizia, posso parlare con qualcuno?"),
  asks("civile", "Mi serve l'atto di nascita di mia figlia, operatore per favore"),
  asks("civile", "Vorrei prenotare il matrimonio in comune e parlare con qualcuno"),
  asks("civile", "Richiesta di cittadinanza, posso parlare con una persona?"),
  asks("civile", "Vorrei il divorzio in comune, con chi parlo?"),
  asks("sociali", "Vorrei parlare con i servizi sociali"),
  asks("sociali", "C'è un contributo economico per le famiglie? Vorrei una persona"),
  asks("sociali", "Assistenza a un anziano con disabilità: con chi parlo?"),
  asks("sociali", "C'è posto in una residenza per anziani? Vorrei parlare con qualcuno"),
  asks("ambiente", "Quando passa la raccolta differenziata? vorrei parlare con qualcuno"),
  asks("turismo", "Visite guidate e turismo: chi mi risponde?"),
  asks("polizia", "Ho pagato la multa due volte, voglio il rimborso, operatore"),
  asks("polizia", "Contrassegno disabili per mia madre, vorrei un operatore"),
  asks("tributi", "Tassa sui rifiuti: non capisco la bolletta, un operatore"),
  asks("tributi", "Ho la residenza qui e devo pagare l'IMU: con chi parlo?"),
  asks("anagrafe", "Quando scade la TARI?", "Vorrei parlare con qualcuno per la carta d'identità"),
  button("scuola", "Buongiorno", "Devo iscrivere mio figlio all'asilo nido", "ok grazie"),
  button("anagrafe", "Quanto costa la carta d'identità?"),
  button("tributi", "Dove si paga l'IMU?", "E se pago in ritardo?"),
  // Nobody clearly: asked.
  asks(null, "Voglio parlare con un operatore"),
  asks(null, "Buongiorno, c'è qualcuno?"),
  asks(null, "Mi serve un certificato, vorrei un operatore"),
  asks(null, "Ho una domanda sulla carta d'identità e sulla TARI, posso parlare con qualcuno?"),
  asks(null, "Quando scade la TARI?", "E per la carta d'identità cosa serve?", "Voglio una persona"),
  asks(null, "La mia domanda non riguarda la TARI, vorrei un operatore"),
  asks(null, "Vorrei segnalare un lampione spento"),
  asks(null, "Il sito non funziona, voglio parlare con una persona"),
  asks(null, "Vorrei pagare, con chi parlo?"),
  asks(null, "Devo cambiare indirizzo sulla patente, con chi parlo?"),
  asks(null, "Sono residente in un altro comune, posso usare la biblioteca? Vorrei parlare con qualcuno"),
  asks(null, "carta dei servizi: dove la trovo? voglio una persona"),
  button(null, "Quando scade la TARI?", "Cosa serve per la carta d'identità?"),
  button(null, "Orari di apertura?"),
];

export const DEPARTMENTS: Group[] = [
  g("billing", "Billing", "Invoices, payments and refunds", ["invoice", "refund", "payment method", "VAT number"]),
  g("support", "Technical support", "Problems with the app and signing in", ["password", "login", "integration", "error message"]),
  g("shipping", "Shipping and returns", "Deliveries, tracking and returns", ["delivery", "tracking number", "return label"]),
  g("sales", "Sales", "Plans, prices and quotes for new customers"),
  g("people", "Human resources", "", ["job application"]),
];

export const ENGLISH: Request[] = [
  asks("billing", "I'd like to talk to someone about my invoice"),
  asks("billing", "Where are my invoices? Can I speak to a person?"),
  asks("billing", "I want a refund for my last order, human please"),
  asks("billing", "I'd like to change my payment method, can someone help?"),
  asks("support", "I can't reset my password, please get me a person"),
  asks("support", "I get an error message when I open the app, I need a human"),
  asks("shipping", "My delivery is late", "talk to a human"),
  asks("shipping", "The tracking number does not work, agent please"),
  asks("sales", "Can I speak with sales?"),
  asks("sales", "I need a quote with prices for 20 seats, who can help me?"),
  asks("people", "I applied for a job, can I talk to someone?"),
  button("support", "How do I change my password?"),
  asks(null, "Talk to a person"),
  asks(null, "Refund for a delivery that never arrived, get me an agent"),
  asks(null, "This is not about my invoice, I want a person"),
  asks(null, "Do you have an office in Rome? I want to talk to someone"),
];

/**
 * Two more organizations, written after the matching was settled on the lists above and before it ran on these: how it does
 * on requests it was not adjusted to.
 */
export const UTILITY: Group[] = [
  g("contratti", "Contratti", "Attivazioni, volture e disdette", ["voltura", "subentro", "nuovo allaccio", "disdetta del contratto"]),
  g("bollette", "Bollette e pagamenti", "Importi, scadenze e rimborsi", ["bolletta", "rateizzazione", "domiciliazione bancaria", "rimborso"]),
  g("guasti", "Guasti", "Perdite d'acqua, mancanza di corrente e pronto intervento", ["perdita d'acqua", "mancanza di corrente", "odore di gas"]),
  g("letture", "Letture del contatore", "", ["autolettura", "sostituzione del contatore"]),
  g("reclami", "Reclami", "Per chi non è soddisfatto della risposta ricevuta", ["reclamo", "conciliazione"]),
];

export const UTILITY_REQUESTS: Request[] = [
  asks("contratti", "Buongiorno, vorrei fare una voltura, posso parlare con un operatore?"),
  asks("contratti", "Devo attivare la luce nella casa nuova: vorrei un nuovo allaccio e una persona che mi segua"),
  asks("contratti", "Voglio disdire il contratto, passatemi qualcuno"),
  asks("contratti", "Quali documenti servono per il subentro?", "voglio parlare con una persona"),
  asks("bollette", "La bolletta di novembre è altissima, voglio un operatore"),
  asks("bollette", "Posso pagare a rate? Vorrei parlare con qualcuno"),
  asks("bollette", "Aspetto ancora il rimborso di marzo, con chi posso parlare?"),
  asks("bollette", "Ho cambiato banca e devo aggiornare la domiciliazione bancaria, operatore grazie"),
  asks("guasti", "C'è una perdita d'acqua in strada, mi serve subito qualcuno"),
  asks("guasti", "Sento odore di gas in cantina, passatemi un operatore"),
  asks("guasti", "Siamo senza corrente da stamattina, voglio parlare con una persona"),
  asks("letture", "Come mando l'autolettura? Mi serve un operatore"),
  asks("letture", "Il contatore è rotto, quando me lo cambiate? Voglio parlare con qualcuno"),
  asks("reclami", "Voglio fare un reclamo, passami una persona"),
  asks("reclami", "Come si presenta un reclamo per una bolletta sbagliata? Vorrei parlare con qualcuno"),
  button("letture", "Dove trovo il numero del contatore?"),
  button("bollette", "Quando scade la bolletta?", "Posso avere la rateizzazione?"),
  asks(null, "Vorrei parlare con un responsabile"),
  asks(null, "Non riesco ad accedere all'area clienti, voglio un operatore"),
  asks(null, "Ho una bolletta sbagliata perché la lettura del contatore non è giusta, con chi parlo?"),
  asks(null, "Per la voltura mi avete mandato una bolletta che non è mia, voglio parlare con qualcuno"),
  asks(null, "Non è per una voltura, voglio solo parlare con una persona"),
  asks(null, "Chi vince la partita stasera? E passami un operatore"),
  button(null, "Avete uffici aperti il sabato?"),
];

export const SCHOOL: Group[] = [
  g("admissions", "Admissions", "Applications, entry requirements and offers", ["application", "entry requirements", "open day"]),
  g("finance", "Student finance", "Tuition fees, scholarships and loans", ["tuition fees", "scholarship", "student loan"]),
  g("housing", "Accommodation", "Rooms on campus and deposits", ["student room", "campus housing"]),
  g("it", "IT help desk", "Accounts, email and Wi-Fi", ["Wi-Fi", "student account", "email password"]),
  g("welfare", "Student wellbeing", "Counselling and disability support"),
];

export const SCHOOL_REQUESTS: Request[] = [
  asks("admissions", "What are the entry requirements for physics? I'd like to talk to a person"),
  asks("admissions", "I sent my application last week and heard nothing, can I speak to someone?"),
  asks("finance", "How do I pay the tuition fees? Get me a human"),
  asks("finance", "Is there a scholarship for overseas students? I want to talk to somebody"),
  asks("housing", "I'm looking for a student room from September, who can I talk to?"),
  asks("it", "The Wi-Fi in the library is down, agent please"),
  asks("it", "I forgot my email password", "talk to a person"),
  asks("welfare", "I need counselling, can I speak with someone?"),
  asks("welfare", "Can I talk to student wellbeing?"),
  asks(null, "I'm a student and I need help from a person"),
  asks(null, "Can I get a scholarship and a student room? I'd like to talk to someone"),
  asks(null, "When is the library open? Can I talk to a person?"),
  button(null, "How do I pay?"),
];
