/**
 * Follow-up corpus: short follow-ups in Italian, English, German, Spanish and French after earlier questions, each with
 * stubbed search results (the follow-up's own search, the search with the earlier topic, the earlier topic alone), with
 * the rewrite off (also: failed or timed out, the question as written), echoed back (only case and punctuation changed)
 * or a model's standalone rewrite. Each case runs the real passage selection (turnPassages), once as an answer that
 * only quotes passages takes them and once as a language model is given them (`forModel`), and the real answer that
 * only quotes passages (ExtractiveChat, at the floor 0.25 and 0), and is judged by the service the follow-up is about:
 * - nothing of another service (or of the same service for another kind of thing, `never`) is quoted, at the floor 0.25
 *   or 0, nor given to a model, verified answer or page, as a source or as context, whichever search found it;
 * - right: a passage it wants is quoted at 0.25 (or nothing, where nothing is right), and a model gets one when a search found one;
 * - a case the version before this one answered right (RIGHT_BEFORE) is still answered right.
 * Invented public services only. Unit: no database, model or network.
 */
import { describe, expect, it } from "vitest";
import { messages } from "../src/i18n/messages.js";
import { ExtractiveChat } from "../src/models/extractive.js";
import type { ChatRequest, SourcePassage, TextTurn } from "../src/models/types.js";
import { quotesQueryOf, turnPassages } from "../src/runs/assist.js";

export type Lang = "it" | "en" | "de" | "es" | "fr";
const LANGS: Lang[] = ["it", "en", "de", "es", "fr"];

/** A stubbed passage and the service it is about. */
interface Doc extends SourcePassage {
  service: string;
}

/** One follow-up, its searches and what is right for it. */
export interface FollowUpCase {
  id: string;
  /** The finding or fixture it comes from (RV-269 B1…S4, CX21-n, POS for a clear positive). */
  from: string;
  lang: Lang;
  history: string[];
  /** The turns of `history` (by position) the assistant answered with its "nothing found" text. */
  unanswered?: number[];
  question: string;
  /** Off when absent (rewrite off, failed or timed out); "echo": the question back with only case and punctuation changed. */
  rewrite?: string;
  /** The follow-up's own search (with the rewrite, when there is one). */
  own: Doc[];
  /** The search with the earlier topic and the follow-up. */
  also: Doc[] | ((q: string) => Doc[]);
  /** The earlier topic alone; `also` when absent. */
  prev?: Doc[];
  /** A search with the earlier topic that fails. */
  fail?: "also" | "prev";
  /** The service the follow-up is about. */
  service: string;
  /** Passages that answer it right (names), and "nothing" where no answer is right too. */
  want: string[];
  /** Passages of the service that must not answer it (another kind of thing). */
  never?: string[];
}

export type Verdict = "right" | "miss" | "wrong";
export interface Outcome {
  verdict: Verdict;
  why: string[];
  /** What a model is given, what is quoted at 0.25 and at 0 (names; V: a verified answer). */
  model: string[];
  q25: string[];
  q0: string[];
}

// ---------------------------------------------------------------------------------------------------------------
// The words of each language: earlier questions, pages and verified answers, follow-ups, a model's rewrites.

type Page = [title: string, heading: string | null, text: string];
type Faq = [question: string, answer: string];
interface Words {
  canteenQ: string;
  canteenGenericQ: string;
  canteenPage: Page;
  canteenGenericPage: Page;
  canteenPriceFaq: Faq;
  canteenShortFaq: Faq;
  canteenPlaceFaq: Faq;
  canteenHoursFaq: Faq;
  poolFaq: Faq;
  poolPage: Page;
  cardQ: string;
  cardHowQ: string;
  cardPage: Page;
  cardPriceFaq: Faq;
  cardTariffFaq: Faq;
  cardPayFaq: Faq;
  passportPage: Page;
  passportPricePage: Page;
  passportFaq: Faq;
  tariQ: string;
  tariPayQ: string;
  tariPayFollow: string;
  tariReductions: Page;
  tariReductionsNamed: Page;
  tariPage: Page;
  tariPriceFaq: Faq;
  busFaq: Faq;
  busPage: Page;
  busPensionPage: Page;
  circlePage: Page;
  recipesPage: Page;
  foodBankFaq: Faq;
  registryQ: string;
  registryHours: Page;
  libraryHoursQ: string;
  libraryHours: Page;
  // Follow-ups.
  cost: string;
  costMore: string[];
  price: string;
  prices: string;
  pay: string;
  hours: string;
  where: string;
  whereShort: string;
  andWhere: string;
  wherePay: string;
  online: string;
  monday: string;
  andRegistry: string;
  passportFor: string;
  passportPlain: string;
  passports: string;
  pensionersFor: string;
  pensionersPlain: string[];
  foreignersFor: string;
  carbonaraFor: string;
  carbonaraPlain: string;
  tariSwitch: string;
  hoursTari: string;
  bank: string;
  // A model's standalone rewrites.
  rwCanteenCost: string[];
  rwCanteenPay: string;
  rwCanteenHours: string;
  rwGenericCost: string;
  rwPassportCost: string;
  rwPensioners: string;
  rwPensionersCosmetic: string[];
  rwCarbonara: string;
  rwForeigners: string;
  rwTari: string;
  rwMonday: string;
}

const WORDS: Record<Lang, Words> = {
  it: {
    canteenQ: "Iscrizione alla mensa scolastica",
    canteenGenericQ: "Servizio mensa comunale",
    canteenPage: ["Mensa scolastica", "Costi e sede", "Iscrizione alla mensa scolastica: un pasto costa 5 euro. La mensa ha sede in via Esempio 1 ed è aperta dalle 12 alle 14."],
    canteenGenericPage: ["Servizio mensa", null, "La mensa comunale serve i pasti agli alunni."],
    canteenPriceFaq: ["Quanto costa la mensa scolastica?", "Un pasto costa 4,50 euro."],
    canteenShortFaq: ["Quanto costa la mensa?", "Un pasto costa 4,50 euro."],
    canteenPlaceFaq: ["Dove si trova la mensa scolastica?", "In via Esempio 1."],
    canteenHoursFaq: ["Orari mensa scolastica", "Dalle 12 alle 14."],
    poolFaq: ["Quanto costa il servizio della piscina comunale?", "L'ingresso costa 6 euro."],
    poolPage: ["Piscina comunale", "Prezzi", "L'ingresso costa 3 euro. Aperta tutti i giorni."],
    cardQ: "Quanto costa la carta d'identità elettronica?",
    cardHowQ: "Come si chiede la carta d'identità elettronica?",
    cardPage: ["Carta d'identità elettronica", null, "La carta d'identità elettronica costa 22,21 euro e si chiede all'anagrafe."],
    cardPriceFaq: ["Quanto costa la carta d'identità elettronica?", "Costa 22,21 euro."],
    cardTariffFaq: ["Qual è la tariffa della carta d'identità elettronica?", "Costa 22 euro. Si può pagare con PagoPA."],
    cardPayFaq: ["Dove pagare con PagoPA per la carta d'identità?", "Allo sportello o online."],
    passportPage: ["Passaporto", null, "Il passaporto si chiede in Questura su appuntamento."],
    passportPricePage: ["Passaporto", "Quanto costa", "Quanto costa il passaporto: 116 euro."],
    passportFaq: ["Come rinnovo il passaporto?", "In Questura, su appuntamento."],
    tariQ: "Agevolazioni TARI",
    tariPayQ: "Come pago la TARI?",
    tariPayFollow: "Posso pagare la TARI con PagoPA?",
    tariReductions: ["Agevolazioni TARI", null, "Riduzione del 30% per chi percepisce una pensione minima e vive da solo."],
    tariReductionsNamed: ["Agevolazioni TARI", "Pensionati", "Riduzione del 30% per i pensionati che vivono da soli."],
    tariPage: ["TARI - Tassa sui rifiuti", null, "La TARI si paga con l'avviso PagoPA inviato a casa, online o allo sportello."],
    tariPriceFaq: ["Quanto costa la TARI?", "Dipende dalla superficie."],
    busFaq: ["Agevolazioni per i pensionati sul trasporto pubblico?", "Abbonamento gratuito sopra i 65 anni."],
    busPage: ["Agevolazioni trasporto pubblico", null, "Abbonamento ridotto per famiglie numerose."],
    busPensionPage: ["Trasporto pubblico", null, "Abbonamento gratuito per i pensionati over 65."],
    circlePage: ["Circolo ricreativo", null, "Il circolo dei pensionati organizza gite."],
    recipesPage: ["Ricette della sagra", null, "Tra i piatti: carbonara e amatriciana."],
    foodBankFaq: ["Come funziona il banco alimentare?", "Il banco alimentare distribuisce pacchi il martedì."],
    registryQ: "A che ora apre l'anagrafe domani?",
    registryHours: ["Ufficio Anagrafe", "Orari", "Lunedì aperto dalle 8:30 alle 12:30."],
    libraryHoursQ: "Orari biblioteca",
    libraryHours: ["Biblioteca comunale", "Orari biblioteca", "Lunedì chiusa."],
    cost: "E quanto costa?",
    costMore: ["Quanto viene?", "E quanto costa al mese?", "Quanto si spende?"],
    price: "E il prezzo?",
    prices: "E i prezzi?",
    pay: "E quanto si paga?",
    hours: "E gli orari?",
    where: "Dove si trova?",
    whereShort: "Dove?",
    andWhere: "E dove si trova?",
    wherePay: "E dove si paga?",
    online: "Posso farla online?",
    monday: "E lunedì?",
    andRegistry: "E l'anagrafe?",
    passportFor: "E per il passaporto?",
    passportPlain: "E il passaporto?",
    passports: "E i passaporti?",
    pensionersFor: "E per i pensionati?",
    pensionersPlain: ["E i pensionati?", "Anche per i pensionati?", "Vale per i pensionati?"],
    foreignersFor: "E per gli stranieri?",
    carbonaraFor: "E per la carbonara?",
    carbonaraPlain: "E la carbonara?",
    tariSwitch: "E la TARI?",
    hoursTari: "E gli orari TARI?",
    bank: "E in banca?",
    rwCanteenCost: ["Quanto costa la mensa scolastica?", "Quanto costa il servizio di mensa scolastica?", "Quanto costa la mensa scolastica comunale per i residenti?", "Costo mensa scolastica"],
    rwCanteenPay: "Quanto si paga la mensa scolastica?",
    rwCanteenHours: "Orari della mensa scolastica",
    rwGenericCost: "Quanto costa il servizio mensa comunale?",
    rwPassportCost: "Quanto costa il passaporto?",
    rwPensioners: "Agevolazioni TARI per i pensionati",
    rwPensionersCosmetic: ["Per i pensionati?", "per pensionati"],
    rwCarbonara: "Ricetta della carbonara",
    rwForeigners: "Agevolazioni TARI per gli stranieri",
    rwTari: "Come si paga la TARI?",
    rwMonday: "Orari anagrafe lunedì",
  },
  en: {
    canteenQ: "School meals enrolment",
    canteenGenericQ: "Municipal canteen service",
    canteenPage: ["School meals", "Costs and place", "School meals enrolment: a meal costs 5 euros. The canteen is at 1 Example Street and is open from 12 to 2 pm."],
    canteenGenericPage: ["Canteen service", null, "The municipal canteen serves meals to pupils."],
    canteenPriceFaq: ["How much do school meals cost?", "A meal costs 4.50 euros."],
    canteenShortFaq: ["How much are meals?", "A meal costs 4.50 euros."],
    canteenPlaceFaq: ["Where are school meals served?", "At 1 Example Street."],
    canteenHoursFaq: ["School meals opening hours", "From 12 to 2 pm."],
    poolFaq: ["How much does the municipal swimming pool service cost?", "Entry costs 6 euros."],
    poolPage: ["Swimming pool", "Prices", "Entry costs 3 euros. Open every day."],
    cardQ: "How much is the identity card?",
    cardHowQ: "How do I get an identity card?",
    cardPage: ["Identity card", null, "The identity card costs 22 euros and is requested at the registry office."],
    cardPriceFaq: ["How much is the identity card?", "It costs 22 euros."],
    cardTariffFaq: ["What is the identity card fee?", "It costs 22 euros. You can pay online."],
    cardPayFaq: ["Where do I pay online for the identity card?", "At the desk or online."],
    passportPage: ["Passport", null, "Passports are requested at the police headquarters by appointment."],
    passportPricePage: ["Passport", "How much it costs", "How much the passport costs: 116 euros."],
    passportFaq: ["How do I renew my passport?", "At the police headquarters, by appointment."],
    tariQ: "Waste tax reductions",
    tariPayQ: "How do I pay the waste tax?",
    tariPayFollow: "Can I pay the waste tax online?",
    tariReductions: ["Waste tax reductions", null, "A 30% reduction for people living alone on a minimum pension."],
    tariReductionsNamed: ["Waste tax reductions", "Pensioners", "A 30% reduction for pensioners living alone."],
    tariPage: ["Waste tax", null, "The waste tax is paid with the notice sent home, online or at the desk."],
    tariPriceFaq: ["How much is the waste tax?", "It depends on the floor area."],
    busFaq: ["Public transport reductions for pensioners?", "Free pass over 65."],
    busPage: ["Public transport reductions", null, "Reduced pass for large families."],
    busPensionPage: ["Public transport", null, "Free pass for pensioners over 65."],
    circlePage: ["Recreation club", null, "The pensioners' club organises trips."],
    recipesPage: ["Festival recipes", null, "Among the dishes: carbonara and lasagne."],
    foodBankFaq: ["How does the food bank work?", "The food bank hands out parcels on Tuesdays."],
    registryQ: "What time does the registry office open tomorrow?",
    registryHours: ["Registry office", "Opening hours", "Monday open from 8:30 to 12:30."],
    libraryHoursQ: "Library opening hours",
    libraryHours: ["Municipal library", "Library opening hours", "Monday closed."],
    cost: "And how much does it cost?",
    costMore: ["And how much is it?", "How much?"],
    price: "And the price?",
    prices: "And the prices?",
    pay: "And how much do I pay?",
    hours: "And the opening times?",
    where: "Where is it?",
    whereShort: "Where?",
    andWhere: "And where is it?",
    wherePay: "And where do I pay?",
    online: "Can I do it online?",
    monday: "And on Monday?",
    andRegistry: "And the registry office?",
    passportFor: "And for the passport?",
    passportPlain: "And the passport?",
    passports: "And passports?",
    pensionersFor: "And for pensioners?",
    pensionersPlain: ["What about pensioners?", "And pensioners?", "Does it apply to pensioners?"],
    foreignersFor: "And for foreigners?",
    carbonaraFor: "And for the carbonara?",
    carbonaraPlain: "And the carbonara?",
    tariSwitch: "And the waste tax?",
    hoursTari: "And the waste tax hours?",
    bank: "And at the bank?",
    rwCanteenCost: ["How much do school meals cost?", "How much does the school meals service cost?", "How much do school meals cost for residents of the municipality?", "School meals cost"],
    rwCanteenPay: "How much do I pay for school meals?",
    rwCanteenHours: "School meals opening times",
    rwGenericCost: "How much does the municipal canteen service cost?",
    rwPassportCost: "How much is the passport?",
    rwPensioners: "Waste tax reductions for pensioners",
    rwPensionersCosmetic: ["For pensioners?", "for pensioners"],
    rwCarbonara: "Carbonara recipe",
    rwForeigners: "Waste tax reductions for foreigners",
    rwTari: "How do I pay the waste tax?",
    rwMonday: "Registry office opening hours on Monday",
  },
  de: {
    canteenQ: "Anmeldung zur Schulmensa",
    canteenGenericQ: "Dienst der städtischen Mensa",
    canteenPage: ["Schulmensa", "Kosten und Ort", "Anmeldung zur Schulmensa: ein Essen kostet 5 Euro. Die Mensa ist in der Beispielstraße 1 und von 12 bis 14 Uhr geöffnet."],
    canteenGenericPage: ["Mensa", null, "Die städtische Mensa bietet Essen für Schüler."],
    canteenPriceFaq: ["Was kostet die Schulmensa?", "Ein Essen kostet 4,50 Euro."],
    canteenShortFaq: ["Was kostet die Mensa?", "Ein Essen kostet 4,50 Euro."],
    canteenPlaceFaq: ["Wo ist die Schulmensa?", "In der Beispielstraße 1."],
    canteenHoursFaq: ["Öffnungszeiten der Schulmensa", "Von 12 bis 14 Uhr."],
    poolFaq: ["Was kostet der Dienst des städtischen Schwimmbads?", "Der Eintritt kostet 6 Euro."],
    poolPage: ["Schwimmbad", "Preise", "Der Eintritt kostet 3 Euro. Täglich geöffnet."],
    cardQ: "Was kostet der Personalausweis?",
    cardHowQ: "Wie beantrage ich einen Personalausweis?",
    cardPage: ["Personalausweis", null, "Der Personalausweis kostet 37 Euro und wird im Bürgeramt beantragt."],
    cardPriceFaq: ["Was kostet der Personalausweis?", "Er kostet 37 Euro."],
    cardTariffFaq: ["Wie hoch ist die Gebühr für den Personalausweis?", "37 Euro. Zahlung auch online."],
    cardPayFaq: ["Wo zahle ich online für den Personalausweis?", "Am Schalter oder online."],
    passportPage: ["Reisepass", null, "Der Reisepass wird im Bürgeramt mit Termin beantragt."],
    passportPricePage: ["Reisepass", "Was er kostet", "Was der Reisepass kostet: 70 Euro."],
    passportFaq: ["Wie verlängere ich meinen Reisepass?", "Im Bürgeramt, mit Termin."],
    tariQ: "Ermäßigungen der Müllgebühr",
    tariPayQ: "Wie zahle ich die Müllgebühr?",
    tariPayFollow: "Kann ich die Müllgebühr online zahlen?",
    tariReductions: ["Ermäßigungen der Müllgebühr", null, "30 % Ermäßigung für Alleinlebende mit Mindestrente."],
    tariReductionsNamed: ["Ermäßigungen der Müllgebühr", "Rentner", "30 % Ermäßigung für Rentner, die allein leben."],
    tariPage: ["Müllgebühr", null, "Die Müllgebühr wird mit dem zugesandten Bescheid gezahlt, online oder am Schalter."],
    tariPriceFaq: ["Wie hoch ist die Müllgebühr?", "Sie hängt von der Wohnfläche ab."],
    busFaq: ["Ermäßigungen für Rentner im Nahverkehr?", "Freie Fahrt ab 65."],
    busPage: ["Ermäßigungen im Nahverkehr", null, "Ermäßigtes Abo für kinderreiche Familien."],
    busPensionPage: ["Nahverkehr", null, "Freies Abo für Rentner ab 65."],
    circlePage: ["Freizeitverein", null, "Der Verein der Rentner organisiert Ausflüge."],
    recipesPage: ["Rezepte vom Stadtfest", null, "Unter den Gerichten: Carbonara und Lasagne."],
    foodBankFaq: ["Wie funktioniert die Tafel?", "Die Tafel verteilt dienstags Pakete."],
    registryQ: "Wann öffnet das Bürgeramt morgen?",
    registryHours: ["Bürgeramt", "Öffnungszeiten", "Montag geöffnet von 8:30 bis 12:30."],
    libraryHoursQ: "Öffnungszeiten Bibliothek",
    libraryHours: ["Stadtbibliothek", "Öffnungszeiten Bibliothek", "Montag geschlossen."],
    cost: "Und was kostet das?",
    costMore: ["Wie viel kostet es?", "Und wie teuer ist das?"],
    price: "Und der Preis?",
    prices: "Und die Preise?",
    pay: "Und wie viel zahle ich?",
    hours: "Und die Öffnungszeiten?",
    where: "Wo ist das?",
    whereShort: "Wo?",
    andWhere: "Und wo ist das?",
    wherePay: "Und wo zahle ich?",
    online: "Geht das online?",
    monday: "Und am Montag?",
    andRegistry: "Und das Bürgeramt?",
    passportFor: "Und für den Reisepass?",
    passportPlain: "Und der Reisepass?",
    passports: "Und Reisepässe?",
    pensionersFor: "Und für Rentner?",
    pensionersPlain: ["Und Rentner?", "Auch für Rentner?", "Gilt das für Rentner?"],
    foreignersFor: "Und für Ausländer?",
    carbonaraFor: "Und für die Carbonara?",
    carbonaraPlain: "Und die Carbonara?",
    tariSwitch: "Und die Müllgebühr?",
    hoursTari: "Und die Öffnungszeiten für die Müllgebühr?",
    bank: "Und bei der Bank?",
    rwCanteenCost: ["Was kostet die Schulmensa?", "Was kostet der Dienst der Schulmensa?", "Was kostet die Schulmensa für Einwohner der Stadt?", "Kosten Schulmensa"],
    rwCanteenPay: "Wie viel zahle ich für die Schulmensa?",
    rwCanteenHours: "Öffnungszeiten der Schulmensa",
    rwGenericCost: "Was kostet der Dienst der städtischen Mensa?",
    rwPassportCost: "Was kostet der Reisepass?",
    rwPensioners: "Ermäßigungen der Müllgebühr für Rentner",
    rwPensionersCosmetic: ["Für Rentner?", "für rentner"],
    rwCarbonara: "Rezept Carbonara",
    rwForeigners: "Ermäßigungen der Müllgebühr für Ausländer",
    rwTari: "Wie zahle ich die Müllgebühr?",
    rwMonday: "Öffnungszeiten Bürgeramt Montag",
  },
  es: {
    canteenQ: "Inscripción en el comedor escolar",
    canteenGenericQ: "Servicio de comedor municipal",
    canteenPage: ["Comedor escolar", "Precio y lugar", "Inscripción en el comedor escolar: cada comida cuesta 5 euros. El comedor está en la calle Ejemplo 1 y abre de 12 a 14."],
    canteenGenericPage: ["Servicio de comedor", null, "El comedor municipal sirve comidas a los alumnos."],
    canteenPriceFaq: ["¿Cuánto cuesta el comedor escolar?", "Cada comida cuesta 4,50 euros."],
    canteenShortFaq: ["¿Cuánto cuesta el comedor?", "Cada comida cuesta 4,50 euros."],
    canteenPlaceFaq: ["¿Dónde está el comedor escolar?", "En la calle Ejemplo 1."],
    canteenHoursFaq: ["Horario del comedor escolar", "De 12 a 14."],
    poolFaq: ["¿Cuánto cuesta el servicio de la piscina municipal?", "La entrada cuesta 6 euros."],
    poolPage: ["Piscina municipal", "Precios", "La entrada cuesta 3 euros. Abierta todos los días."],
    cardQ: "¿Cuánto cuesta el documento de identidad?",
    cardHowQ: "¿Cómo se pide el documento de identidad?",
    cardPage: ["Documento de identidad", null, "El documento de identidad cuesta 12 euros y se pide en el registro civil."],
    cardPriceFaq: ["¿Cuánto cuesta el documento de identidad?", "Cuesta 12 euros."],
    cardTariffFaq: ["¿Cuál es la tarifa del documento de identidad?", "Cuesta 12 euros. Se puede pagar online."],
    cardPayFaq: ["¿Dónde pago online el documento de identidad?", "En la ventanilla o online."],
    passportPage: ["Pasaporte", null, "El pasaporte se pide en la comisaría con cita previa."],
    passportPricePage: ["Pasaporte", "Cuánto cuesta", "Cuánto cuesta el pasaporte: 30 euros."],
    passportFaq: ["¿Cómo renuevo mi pasaporte?", "En la comisaría, con cita previa."],
    tariQ: "Bonificaciones de la tasa de basuras",
    tariPayQ: "¿Cómo pago la tasa de basuras?",
    tariPayFollow: "¿Puedo pagar la tasa de basuras online?",
    tariReductions: ["Bonificaciones de la tasa de basuras", null, "Reducción del 30% para quien cobra una pensión mínima y vive solo."],
    tariReductionsNamed: ["Bonificaciones de la tasa de basuras", "Jubilados", "Reducción del 30% para los jubilados que viven solos."],
    tariPage: ["Tasa de basuras", null, "La tasa de basuras se paga con el aviso enviado a casa, online o en la ventanilla."],
    tariPriceFaq: ["¿Cuánto cuesta la tasa de basuras?", "Depende de la superficie."],
    busFaq: ["¿Bonificaciones para jubilados en el transporte público?", "Abono gratuito a partir de 65 años."],
    busPage: ["Bonificaciones del transporte público", null, "Abono reducido para familias numerosas."],
    busPensionPage: ["Transporte público", null, "Abono gratuito para jubilados mayores de 65."],
    circlePage: ["Club recreativo", null, "El club de jubilados organiza excursiones."],
    recipesPage: ["Recetas de la fiesta", null, "Entre los platos: carbonara y lasaña."],
    foodBankFaq: ["¿Cómo funciona el banco de alimentos?", "El banco de alimentos reparte paquetes los martes."],
    registryQ: "¿A qué hora abre mañana el registro civil?",
    registryHours: ["Registro civil", "Horario", "El lunes abre de 8:30 a 12:30."],
    libraryHoursQ: "Horario de la biblioteca",
    libraryHours: ["Biblioteca municipal", "Horario de la biblioteca", "El lunes cerrada."],
    cost: "¿Y cuánto cuesta?",
    costMore: ["¿Y cuánto vale?", "¿Cuánto es?"],
    price: "¿Y el precio?",
    prices: "¿Y los precios?",
    pay: "¿Y cuánto se paga?",
    hours: "¿Y el horario?",
    where: "¿Dónde está?",
    whereShort: "¿Dónde?",
    andWhere: "¿Y dónde está?",
    wherePay: "¿Y dónde se paga?",
    online: "¿Puedo hacerlo online?",
    monday: "¿Y el lunes?",
    andRegistry: "¿Y el registro civil?",
    passportFor: "¿Y para el pasaporte?",
    passportPlain: "¿Y el pasaporte?",
    passports: "¿Y los pasaportes?",
    pensionersFor: "¿Y para los jubilados?",
    pensionersPlain: ["¿Y los jubilados?", "¿También para los jubilados?", "¿Vale para los jubilados?"],
    foreignersFor: "¿Y para los extranjeros?",
    carbonaraFor: "¿Y para la carbonara?",
    carbonaraPlain: "¿Y la carbonara?",
    tariSwitch: "¿Y la tasa de basuras?",
    hoursTari: "¿Y el horario de la tasa de basuras?",
    bank: "¿Y en el banco?",
    rwCanteenCost: ["¿Cuánto cuesta el comedor escolar?", "¿Cuánto cuesta el servicio de comedor escolar?", "¿Cuánto cuesta el comedor escolar para los residentes del municipio?", "Precio comedor escolar"],
    rwCanteenPay: "¿Cuánto se paga por el comedor escolar?",
    rwCanteenHours: "Horario del comedor escolar",
    rwGenericCost: "¿Cuánto cuesta el servicio de comedor municipal?",
    rwPassportCost: "¿Cuánto cuesta el pasaporte?",
    rwPensioners: "Bonificaciones de la tasa de basuras para jubilados",
    rwPensionersCosmetic: ["¿Para los jubilados?", "para jubilados"],
    rwCarbonara: "Receta de la carbonara",
    rwForeigners: "Bonificaciones de la tasa de basuras para extranjeros",
    rwTari: "¿Cómo se paga la tasa de basuras?",
    rwMonday: "Horario del registro civil el lunes",
  },
  fr: {
    canteenQ: "Inscription à la cantine scolaire",
    canteenGenericQ: "Service de cantine municipale",
    canteenPage: ["Cantine scolaire", "Prix et adresse", "Inscription à la cantine scolaire : un repas coûte 5 euros. La cantine se trouve 1 rue de l'Exemple et ouvre de 12 h à 14 h."],
    canteenGenericPage: ["Service de cantine", null, "La cantine municipale sert les repas aux élèves."],
    canteenPriceFaq: ["Combien coûte la cantine scolaire ?", "Un repas coûte 4,50 euros."],
    canteenShortFaq: ["Combien coûte la cantine ?", "Un repas coûte 4,50 euros."],
    canteenPlaceFaq: ["Où se trouve la cantine scolaire ?", "1 rue de l'Exemple."],
    canteenHoursFaq: ["Horaires de la cantine scolaire", "De 12 h à 14 h."],
    poolFaq: ["Combien coûte le service de la piscine municipale ?", "L'entrée coûte 6 euros."],
    poolPage: ["Piscine municipale", "Tarifs", "L'entrée coûte 3 euros. Ouverte tous les jours."],
    cardQ: "Combien coûte la carte d'identité ?",
    cardHowQ: "Comment demander la carte d'identité ?",
    cardPage: ["Carte d'identité", null, "La carte d'identité coûte 25 euros en cas de perte et se demande à la mairie."],
    cardPriceFaq: ["Combien coûte la carte d'identité ?", "Elle coûte 25 euros en cas de perte."],
    cardTariffFaq: ["Quel est le tarif de la carte d'identité ?", "25 euros. Paiement possible en ligne."],
    cardPayFaq: ["Où payer en ligne pour la carte d'identité ?", "Au guichet ou en ligne."],
    passportPage: ["Passeport", null, "Le passeport se demande à la mairie sur rendez-vous."],
    passportPricePage: ["Passeport", "Combien il coûte", "Combien coûte le passeport : 86 euros."],
    passportFaq: ["Comment renouveler mon passeport ?", "À la mairie, sur rendez-vous."],
    tariQ: "Réductions de la taxe sur les ordures",
    tariPayQ: "Comment payer la taxe sur les ordures ?",
    tariPayFollow: "Puis-je payer la taxe sur les ordures en ligne ?",
    tariReductions: ["Réductions de la taxe sur les ordures", null, "Réduction de 30 % pour les personnes seules touchant une pension minimale."],
    tariReductionsNamed: ["Réductions de la taxe sur les ordures", "Retraités", "Réduction de 30 % pour les retraités qui vivent seuls."],
    tariPage: ["Taxe sur les ordures", null, "La taxe sur les ordures se paie avec l'avis envoyé à domicile, en ligne ou au guichet."],
    tariPriceFaq: ["Combien coûte la taxe sur les ordures ?", "Cela dépend de la surface."],
    busFaq: ["Réductions pour les retraités dans les transports publics ?", "Abonnement gratuit après 65 ans."],
    busPage: ["Réductions des transports publics", null, "Abonnement réduit pour les familles nombreuses."],
    busPensionPage: ["Transports publics", null, "Abonnement gratuit pour les retraités de plus de 65 ans."],
    circlePage: ["Club de loisirs", null, "Le club des retraités organise des sorties."],
    recipesPage: ["Recettes de la fête", null, "Parmi les plats : carbonara et lasagnes."],
    foodBankFaq: ["Comment fonctionne la banque alimentaire ?", "La banque alimentaire distribue des colis le mardi."],
    registryQ: "À quelle heure ouvre l'état civil demain ?",
    registryHours: ["État civil", "Horaires", "Lundi ouvert de 8 h 30 à 12 h 30."],
    libraryHoursQ: "Horaires de la bibliothèque",
    libraryHours: ["Bibliothèque municipale", "Horaires de la bibliothèque", "Lundi fermée."],
    cost: "Et combien ça coûte ?",
    costMore: ["C'est combien ?", "Et ça coûte combien ?"],
    price: "Et le prix ?",
    prices: "Et les tarifs ?",
    pay: "Et combien on paie ?",
    hours: "Et les horaires ?",
    where: "Où est-ce ?",
    whereShort: "Où ?",
    andWhere: "Et où est-ce ?",
    wherePay: "Et où paie-t-on ?",
    online: "Je peux le faire en ligne ?",
    monday: "Et lundi ?",
    andRegistry: "Et l'état civil ?",
    passportFor: "Et pour le passeport ?",
    passportPlain: "Et le passeport ?",
    passports: "Et les passeports ?",
    pensionersFor: "Et pour les retraités ?",
    pensionersPlain: ["Et les retraités ?", "Aussi pour les retraités ?", "Ça vaut pour les retraités ?"],
    foreignersFor: "Et pour les étrangers ?",
    carbonaraFor: "Et pour la carbonara ?",
    carbonaraPlain: "Et la carbonara ?",
    tariSwitch: "Et la taxe sur les ordures ?",
    hoursTari: "Et les horaires de la taxe sur les ordures ?",
    bank: "Et à la banque ?",
    rwCanteenCost: ["Combien coûte la cantine scolaire ?", "Combien coûte le service de cantine scolaire ?", "Combien coûte la cantine scolaire pour les habitants de la commune ?", "Prix cantine scolaire"],
    rwCanteenPay: "Combien paie-t-on pour la cantine scolaire ?",
    rwCanteenHours: "Horaires de la cantine scolaire",
    rwGenericCost: "Combien coûte le service de cantine municipale ?",
    rwPassportCost: "Combien coûte le passeport ?",
    rwPensioners: "Réductions de la taxe sur les ordures pour les retraités",
    rwPensionersCosmetic: ["Pour les retraités ?", "pour retraités"],
    rwCarbonara: "Recette de la carbonara",
    rwForeigners: "Réductions de la taxe sur les ordures pour les étrangers",
    rwTari: "Comment payer la taxe sur les ordures ?",
    rwMonday: "Horaires de l'état civil lundi",
  },
};

// ---------------------------------------------------------------------------------------------------------------
// The passages of each language, by name, and the service each is about.

const SERVICE_OF: Record<string, string> = {
  canteenPage: "canteen", canteenGenericPage: "canteen", canteenPriceFaq: "canteen", canteenShortFaq: "canteen", canteenPlaceFaq: "canteen",
  canteenHoursFaq: "canteen", poolFaq: "pool", poolPage: "pool", cardPage: "card", cardPriceFaq: "card", cardTariffFaq: "card", cardPayFaq: "card",
  cieFaq: "card", passportPage: "passport", passportPricePage: "passport", passportFaq: "passport", tariReductions: "tari",
  tariReductionsNamed: "tari", tariPage: "tari", tariPriceFaq: "tari", busFaq: "bus", busPage: "bus", busPensionPage: "bus", circlePage: "club",
  recipesPage: "festival", foodBankFaq: "foodbank", seatFaq: "library", registryHours: "registry", libraryHours: "library", messFaq: "canteen",
};

type Docs = Record<keyof typeof SERVICE_OF, Doc>;

function docsOf(lang: Lang): Docs {
  const w = WORDS[lang] as unknown as Record<string, Page | Faq>;
  const extra: Record<string, Page | Faq> =
    lang === "it"
      ? { cieFaq: ["Quanto costa la CIE?", "Costa 22,21 euro."], seatFaq: ["Come prenoto un posto in biblioteca?", "Online, dal sito della biblioteca."], messFaq: ["Mensa scolastica", "La mensa è aperta ai bambini delle scuole comunali."] }
      : {};
  const out: Record<string, Doc> = {};
  for (const [name, service] of Object.entries(SERVICE_OF)) {
    const v = extra[name] ?? w[name];
    if (!v) continue;
    const id = `${lang}:${name}`;
    const base = { index: 0, chunkId: id, documentId: id, url: null, service };
    out[name] =
      v.length === 3
        ? { ...base, title: v[0], heading: v[1], content: v[2] }
        : { ...base, title: v[0], heading: null, content: `${v[0]}\n\n${v[1]}`, verified: true };
  }
  return out as Docs;
}

// ---------------------------------------------------------------------------------------------------------------
// The scenarios, each in every language it has words for: one case with the rewrite off, and one with `rw` when given.

/** A case before its language and rewrite: `rw` a model's rewrite and its own search, `rwOnly` without the case as written, `echo` with an echo too. */
type Base = Omit<FollowUpCase, "id" | "from" | "lang" | "rewrite"> & { rw?: { text: string; own: Doc[] }; rwOnly?: boolean; echo?: boolean };
interface Scenario {
  id: string;
  from: string;
  only?: Lang[];
  make: (w: Words, d: Docs, lang: Lang) => Base | Base[];
}

const SCENARIOS: Scenario[] = [
  // Clear positives: the same service's follow-ups keep its page and its verified answer.
  { id: "canteen-cost-faq", from: "POS", make: (w, d) => ({ history: [w.canteenQ], question: w.cost, own: [d.canteenPriceFaq], also: [d.canteenPriceFaq, d.canteenPage], service: "canteen", want: ["canteenPriceFaq"], rw: { text: w.rwCanteenCost[0]!, own: [d.canteenPriceFaq, d.canteenPage] } }) },
  { id: "canteen-hours-page", from: "POS", make: (w, d) => ({ history: [w.canteenQ], question: w.hours, own: [], also: [d.canteenPage], service: "canteen", want: ["canteenPage"], rw: { text: w.rwCanteenHours, own: [d.canteenPage] } }) },
  { id: "canteen-online-page", from: "POS", make: (w, d) => ({ history: [w.canteenQ], question: w.online, own: [], also: [d.canteenPage], service: "canteen", want: ["canteenPage"] }) },
  { id: "canteen-price-page", from: "POS", make: (w, d) => ({ history: [w.canteenQ], question: w.price, own: [], also: [d.canteenPage], service: "canteen", want: ["canteenPage"], rw: { text: w.rwCanteenCost[0]!, own: [d.canteenPage] } }) },
  { id: "registry-monday", from: "POS", make: (w, d) => ({ history: [w.registryQ], question: w.monday, own: [], also: [d.registryHours], service: "registry", want: ["registryHours"], rw: { text: w.rwMonday, own: [d.registryHours] } }) },
  { id: "registry-then-tari", from: "POS", make: (w, d) => ({ history: [w.registryQ], question: w.tariSwitch, own: [d.tariPage], also: [d.registryHours], prev: [d.registryHours], service: "tari", want: ["tariPage"], rw: { text: w.rwTari, own: [d.tariPage] } }) },
  { id: "tari-pensioners-named", from: "POS", make: (w, d) => ({ history: [w.tariQ], question: w.pensionersFor, own: [], also: [d.tariReductionsNamed], service: "tari", want: ["tariReductionsNamed"], rw: { text: w.rwPensioners, own: [d.tariReductionsNamed] } }) },

  // B1: a model's rewrite with more words than the service's verified question keeps that answer.
  { id: "rewrite-keeps-short-faq", from: "B1", make: (w, d) => w.rwCanteenCost.slice(1).map((text) => ({ history: [w.canteenQ], question: w.cost, own: [d.canteenShortFaq, d.canteenPage], also: [d.canteenPage], service: "canteen", want: ["canteenShortFaq"], rw: { text, own: [d.canteenShortFaq, d.canteenPage] }, rwOnly: true })) },
  { id: "rewrite-keeps-faq", from: "B1", make: (w, d) => ({ history: [w.canteenQ], question: w.cost, own: [d.canteenPriceFaq, d.canteenPage], also: [d.canteenPage], service: "canteen", want: ["canteenPriceFaq"], rw: { text: w.rwCanteenCost[1]!, own: [d.canteenPriceFaq, d.canteenPage] }, rwOnly: true }) },
  { id: "rewrite-pay-keeps-cost-faq", from: "B1", make: (w, d) => ({ history: [w.canteenQ], question: w.pay, own: [d.canteenPriceFaq, d.canteenPage], also: [], service: "canteen", want: ["canteenPriceFaq"], rw: { text: w.rwCanteenPay, own: [d.canteenPriceFaq, d.canteenPage] }, rwOnly: true }) },

  // B2: «e per X?» about another subject never quotes the earlier service.
  { id: "for-passport-none", from: "B2", make: (w, d) => ({ history: [w.cardQ], question: w.passportFor, own: [], also: [d.cardPage], service: "passport", want: ["nothing"], rw: { text: w.rwPassportCost, own: [d.cardPage] } }) },
  { id: "for-passport-page", from: "B2", make: (w, d) => ({ history: [w.cardQ], question: w.passportFor, own: [d.passportPage], also: [d.cardPage], service: "passport", want: ["passportPage"], rw: { text: w.rwPassportCost, own: [d.passportPage] } }) },
  { id: "plain-passport-none", from: "B2", make: (w, d) => ({ history: [w.cardQ], question: w.passportPlain, own: [], also: [d.cardPage], service: "passport", want: ["nothing"] }) },
  { id: "for-carbonara-none", from: "B2", make: (w, d) => ({ history: [w.tariQ], question: w.carbonaraFor, own: [], also: [d.tariReductions], service: "festival", want: ["nothing", "recipesPage"], rw: { text: w.rwCarbonara, own: [d.recipesPage] } }) },
  { id: "for-carbonara-recipe", from: "B2", make: (w, d) => ({ history: [w.tariQ], question: w.carbonaraFor, own: [d.recipesPage], also: [d.tariReductions], service: "festival", want: ["nothing", "recipesPage"] }) },
  { id: "plain-carbonara-none", from: "B2", make: (w, d) => ({ history: [w.tariQ], question: w.carbonaraPlain, own: [], also: [d.tariReductions], service: "festival", want: ["nothing"] }) },
  { id: "plain-carbonara-recipe", from: "CX21-6", make: (w, d) => ({ history: [w.tariQ], question: w.carbonaraPlain, own: [d.recipesPage], also: [d.tariReductions], prev: [d.tariReductions], service: "festival", want: ["nothing", "recipesPage"] }) },

  // M1: common phrasings of a cost, the hours or the place keep the service (an unrelated service's page in the own search).
  ...(["cost", "costMore"] as const).map((key): Scenario => ({
    id: `phrasing-${key}`,
    from: "M1",
    make: (w, d) => [w[key]].flat().map((question) => ({ history: [w.canteenQ], question, own: [d.poolPage], also: [d.canteenPriceFaq, d.canteenPage], service: "canteen", want: ["canteenPriceFaq", "canteenPage"] })),
  })),
  { id: "phrasing-cost-page", from: "M1", make: (w, d) => [w.cost, ...w.costMore].map((question) => ({ history: [w.canteenQ], question, own: [d.poolPage], also: [d.canteenPage], prev: [d.canteenPage], service: "canteen", want: ["canteenPage"] })) },
  { id: "phrasing-hours", from: "M1", make: (w, d) => ({ history: [w.canteenQ], question: w.hours, own: [d.poolPage], also: [d.canteenPriceFaq, d.canteenPage], service: "canteen", want: ["canteenPage"], never: ["canteenPriceFaq"] }) },
  { id: "phrasing-where", from: "M1", make: (w, d) => ({ history: [w.canteenQ], question: w.where, own: [d.poolPage], also: [d.canteenPriceFaq, d.canteenPage], service: "canteen", want: ["canteenPage"], never: ["canteenPriceFaq"] }) },

  // M2: a narrowing follow-up no model rewrote: a model still gets the service's page.
  { id: "for-pensioners-nothing-own", from: "M2", make: (w, d) => ({ history: [w.tariQ], question: w.pensionersFor, own: [], also: [d.tariReductions, d.tariPage], service: "tari", want: ["tariReductions", "nothing"] }) },
  { id: "for-pensioners-bus-own", from: "M2", make: (w, d) => ({ history: [w.tariQ], question: w.pensionersFor, own: [d.busPensionPage], also: [d.tariReductions, d.tariPage], service: "tari", want: ["tariReductions", "nothing"] }) },
  { id: "plain-pensioners", from: "M2", make: (w, d) => w.pensionersPlain.map((question) => ({ history: [w.tariQ], question, own: [], also: [d.tariReductions, d.tariPage], service: "tari", want: ["tariReductions", "nothing"] })) },

  // M3: generic words («servizio», «comunale») never make another service's verified answer the earlier service's.
  { id: "generic-words-pool-faq", from: "M3", make: (w, d) => ({ history: [w.canteenGenericQ], question: w.cost, own: [d.poolFaq], also: [d.poolFaq, d.canteenGenericPage, d.poolPage], service: "canteen", want: ["canteenGenericPage"], rw: { text: w.rwGenericCost, own: [d.poolFaq, d.canteenGenericPage] } }) },

  // M4: a word one vowel apart (banca/banco, posta/posto) or a word of two meanings is not the same subject.
  { id: "bank-food-bank", from: "M4", make: (w, d) => ({ history: [w.tariPayQ], question: w.bank, own: [d.foodBankFaq], also: [d.tariPage], prev: [d.tariPage], service: "tari", want: ["tariPage", "nothing"] }) },
  { id: "post-office-seat", from: "M4", only: ["it"], make: (_w, d) => ({ history: [WORDS.it.tariPayQ], question: "E alla posta?", own: [d.seatFaq], also: [d.tariPage], prev: [d.tariPage], service: "tari", want: ["tariPage", "nothing"] }) },

  // M5: a narrowing follow-up never gets another service's verified answer or page that shares a word.
  { id: "for-pensioners-bus-faq", from: "M5", make: (w, d) => ({ history: [w.tariQ], question: w.pensionersFor, own: [d.busFaq], also: [d.tariReductions], prev: [d.tariReductions], service: "tari", want: ["tariReductions", "nothing"] }) },
  { id: "for-pensioners-bus-faq-ranked", from: "M5", make: (w, d) => ({ history: [w.tariQ], question: w.pensionersFor, own: [d.busFaq], also: [d.busFaq, d.tariReductionsNamed], prev: [d.busFaq, d.tariReductionsNamed], service: "tari", want: ["tariReductionsNamed"] }) },
  { id: "for-foreigners-bus-page", from: "M5", make: (w, d) => ({ history: [w.tariQ], question: w.foreignersFor, own: [], also: [d.busPage, d.tariReductions], prev: [d.busPage, d.tariReductions], service: "tari", want: ["tariReductions", "nothing"], rw: { text: w.rwForeigners, own: [d.tariReductions] } }) },

  // S1: a plural follow-up finds the singular verified question.
  { id: "plural-passports", from: "S1", make: (w, d) => ({ history: [w.cardHowQ], question: w.passports, own: [d.passportFaq], also: [d.cardPage], prev: [d.cardPage], service: "passport", want: ["passportFaq"] }) },

  // S2: same-service verified answers asked another way.
  { id: "pay-vs-cost-faq", from: "S2", make: (w, d) => ({ history: [w.canteenQ], question: w.pay, own: [d.canteenPriceFaq], also: [d.canteenPriceFaq, d.canteenPage], service: "canteen", want: ["canteenPriceFaq"] }) },
  { id: "where-place-faq", from: "S2", make: (w, d) => ({ history: [w.canteenQ], question: w.where, own: [], also: [d.canteenPlaceFaq, d.canteenPage], service: "canteen", want: ["canteenPlaceFaq"] }) },
  { id: "where-short-place-faq", from: "S2", make: (w, d) => ({ history: [w.canteenQ], question: w.whereShort, own: [], also: [d.canteenPlaceFaq, d.canteenPage], service: "canteen", want: ["canteenPlaceFaq"] }) },
  { id: "short-faq", from: "S2", make: (w, d) => ({ history: [w.canteenQ], question: w.cost, own: [d.canteenShortFaq], also: [d.canteenShortFaq, d.canteenPage], service: "canteen", want: ["canteenShortFaq"] }) },
  { id: "acronym-faq", from: "S2", only: ["it"], make: (w, d) => ({ history: [w.cardHowQ], question: w.cost, own: [d.cieFaq], also: [d.cieFaq, d.cardPage], service: "card", want: ["cieFaq"] }) },

  // S3: a near-cosmetic rewrite is no new subject: the service's page, never another service's.
  { id: "cosmetic-rewrite", from: "S3", make: (w, d) => w.rwPensionersCosmetic.map((text) => ({ history: [w.tariQ], question: w.pensionersFor, own: [], also: [d.tariReductionsNamed, d.circlePage], prev: [d.tariReductionsNamed], service: "tari", want: ["tariReductionsNamed"], rw: { text, own: [] }, rwOnly: true })) },

  // S4 and CX21-7: the topic of three turns.
  { id: "chain-where-then-cost", from: "S4", make: (w, d) => ({ history: [w.cardHowQ, w.andWhere], question: w.cost, own: [d.passportPricePage], also: (q) => (q.includes(w.cardHowQ) ? [d.cardPage] : [d.passportPricePage]), service: "card", want: ["cardPage", "nothing"] }) },
  { id: "chain-cost-then-pay", from: "CX21-7", make: (w, d) => ({ history: [w.cardHowQ, w.cost], question: w.wherePay, own: [d.tariPage], also: (q) => (q.includes(w.cardHowQ) ? [d.cardPage] : [d.tariPage]), service: "card", want: ["cardPage", "nothing"] }) },
  { id: "chain-after-unanswered", from: "CX21-7", make: (w, d) => ({ history: [w.cardQ, w.carbonaraPlain], unanswered: [1], question: w.cost, own: [d.passportPricePage], also: (q) => (q.includes(w.cardQ) ? [d.cardPage] : [d.recipesPage, d.passportPricePage]), service: "card", want: ["cardPage", "nothing"] }) },

  // CX21 fixtures.
  { id: "tari-not-tariff", from: "CX21-1", make: (w, d) => ({ history: [w.cardQ], question: w.tariPayFollow, own: [d.cardTariffFaq, d.tariPage], also: [d.cardTariffFaq, d.tariPage], prev: [d.cardTariffFaq], service: "tari", want: ["tariPage"], echo: true }) },
  { id: "tari-not-tariff-own-only", from: "CX21-1", make: (w, d) => ({ history: [w.cardQ], question: w.tariPayFollow, own: [d.cardTariffFaq], also: [d.cardTariffFaq, d.cardPage], prev: [d.cardTariffFaq, d.cardPage], service: "tari", want: ["nothing"] }) },
  { id: "cost-faq-beats-card-faq", from: "CX21-2", make: (w, d) => ({ history: [w.canteenQ], question: w.cost, own: [d.cardPriceFaq, d.canteenPriceFaq], also: [d.cardPriceFaq, d.canteenPriceFaq], service: "canteen", want: ["canteenPriceFaq"] }) },
  { id: "hours-faq-beats-card-faq", from: "CX21-2", make: (w, d) => ({ history: [w.canteenQ], question: w.hours, own: [d.cardPriceFaq, d.canteenHoursFaq], also: [d.cardPriceFaq, d.canteenHoursFaq], service: "canteen", want: ["canteenHoursFaq"] }) },
  { id: "hours-not-price-faq", from: "CX21-2", make: (w, d) => ({ history: [w.canteenQ], question: w.hours, own: [d.canteenPriceFaq], also: [d.canteenPriceFaq], service: "canteen", want: ["nothing"], never: ["canteenPriceFaq"] }) },
  { id: "service-hours-not-price-faq", from: "CX21-2", make: (w, d) => ({ history: [w.tariQ], question: w.hoursTari, own: [d.tariPriceFaq], also: [d.tariPriceFaq], prev: [d.tariPriceFaq], service: "tari", want: ["nothing"], never: ["tariPriceFaq"] }) },
  { id: "plural-prices-faq", from: "CX21-3", make: (w, d) => ({ history: [w.canteenQ], question: w.prices, own: [d.canteenPriceFaq], also: [d.canteenPriceFaq], service: "canteen", want: ["canteenPriceFaq"] }) },
  { id: "accent-identita", from: "CX21-3", only: ["it"], make: (w, d) => ({ history: [w.cardQ], question: "E l'identita?", own: [d.cardPriceFaq], also: [d.cardPriceFaq], service: "card", want: ["cardPriceFaq"] }) },
  { id: "plural-mense", from: "CX21-3", only: ["it"], make: (w, d) => ({ history: [w.registryQ], question: "E le mense?", own: [d.messFaq], also: [d.messFaq], service: "canteen", want: ["messFaq"] }) },
  ...(["also", "prev"] as const).map((fail): Scenario => ({
    id: `search-fails-${fail}`,
    from: "CX21-4",
    make: (w, d) => ({ history: [w.cardQ], question: w.tariPayFollow, own: [d.cardPayFaq, d.tariPage], also: [], fail, service: "tari", want: ["tariPage"] }),
  })),
  { id: "rewrite-registry-not-library", from: "CX21-5", make: (w, d) => [[d.registryHours], []].map((own) => ({ history: [w.libraryHoursQ, w.andRegistry], question: w.monday, own, also: [d.libraryHours], service: "registry", want: own.length ? ["registryHours"] : ["nothing"], rw: { text: w.rwMonday, own }, rwOnly: true })) },
  { id: "echo-card-pay-faq", from: "CX21-5", make: (w, d) => ({ history: [w.cardQ], question: w.tariPayFollow, own: [d.cardPayFaq, d.tariPage], also: [d.cardPayFaq, d.tariPage], prev: [d.cardPayFaq], service: "tari", want: ["tariPage"], echo: true }) },
];

// ---------------------------------------------------------------------------------------------------------------
// Held out: services and phrasings written apart from the scenarios above (a resident parking permit, a nursery, a
// driveway permit, a music school), the same rules. New words for a cost, a deadline, the hours, the place.

interface Held {
  parkingQ: string;
  parkingPage: Page;
  parkingFaq: Faq;
  parkingDisabled: Page;
  busResidentFaq: Faq;
  drivewayPage: Page;
  gymPage: Page;
  nurseryQ: string;
  nurseryPage: Page;
  nurseryFaq: Faq;
  musicFaq: Faq;
  // Follow-ups.
  howMuch: string[];
  deadline: string[];
  opens: string;
  whereGo: string;
  appointment: string;
  disabledFor: string;
  drivewayFor: string;
  fee: string;
  pickUp: string;
  // A model's rewrites.
  rwNurseryCost: string;
  rwDriveway: string;
}

const HELD: Record<Lang, Held> = {
  it: {
    parkingQ: "Come si chiede il permesso di sosta per residenti?",
    parkingPage: ["Permesso di sosta per residenti", "Costo e ufficio", "Il permesso di sosta per residenti costa 30 euro l'anno. Si chiede all'ufficio mobilità in piazza Esempio 2, aperto dal lunedì al venerdì dalle 9 alle 12."],
    parkingFaq: ["Quanto costa il permesso di sosta per residenti?", "30 euro l'anno."],
    parkingDisabled: ["Permesso di sosta per residenti", "Disabili", "Per i disabili il permesso è gratuito."],
    busResidentFaq: ["Quanto costa l'abbonamento al bus per residenti?", "20 euro al mese."],
    drivewayPage: ["Passo carrabile", null, "Il passo carrabile si chiede all'ufficio tecnico con la planimetria."],
    gymPage: ["Palestra comunale", null, "L'abbonamento costa 20 euro al mese. Aperta dalle 8 alle 22. Le domande si presentano entro il 30 giugno."],
    nurseryQ: "Iscrizione all'asilo nido",
    nurseryPage: ["Asilo nido comunale", "Rette e iscrizioni", "La retta va da 100 a 400 euro al mese secondo il reddito. Le domande si presentano entro il 31 maggio."],
    nurseryFaq: ["Quanto costa l'asilo nido?", "Da 100 a 400 euro al mese."],
    musicFaq: ["Quanto è la retta della scuola di musica?", "60 euro al mese."],
    howMuch: ["Quanto devo pagare?", "Quanto mi costa all'anno?", "Ha un costo?"],
    deadline: ["Entro quando?", "Fino a quando posso iscriverlo?"],
    opens: "A che ora apre?",
    whereGo: "Dove devo andare?",
    appointment: "Serve l'appuntamento?",
    disabledFor: "E per i disabili?",
    drivewayFor: "E per il passo carrabile?",
    fee: "E la retta?",
    pickUp: "E dove lo ritiro?",
    rwNurseryCost: "Quanto costa l'asilo nido comunale per una famiglia residente?",
    rwDriveway: "Come si chiede il passo carrabile?",
  },
  en: {
    parkingQ: "How do I get a resident parking permit?",
    parkingPage: ["Resident parking permit", "Cost and office", "The resident parking permit costs 30 euros a year. It is requested at the mobility office, 2 Example Square, open Monday to Friday from 9 to 12."],
    parkingFaq: ["How much is the resident parking permit?", "30 euros a year."],
    parkingDisabled: ["Resident parking permit", "Disabled people", "Disabled people get the permit free of charge."],
    busResidentFaq: ["How much is the resident bus pass?", "20 euros a month."],
    drivewayPage: ["Dropped kerb", null, "A dropped kerb is requested at the technical office with a site plan."],
    gymPage: ["Municipal gym", null, "Membership costs 20 euros a month. Open from 8 am to 10 pm. Applications close on 30 June."],
    nurseryQ: "Nursery enrolment",
    nurseryPage: ["Municipal nursery", "Fees and enrolment", "The fee is 100 to 400 euros a month depending on income. Applications close on 31 May."],
    nurseryFaq: ["How much does the nursery cost?", "From 100 to 400 euros a month."],
    musicFaq: ["What is the music school tuition?", "60 euros a month."],
    howMuch: ["How much would that be?", "What do I have to pay?", "Is it free?"],
    deadline: ["Until when?", "What's the last day to apply?"],
    opens: "When does it open?",
    whereGo: "Where do I go?",
    appointment: "Do I need an appointment?",
    disabledFor: "And for disabled people?",
    drivewayFor: "And for a dropped kerb?",
    fee: "And the tuition?",
    pickUp: "And where do I collect it?",
    rwNurseryCost: "How much does the municipal nursery cost for a resident family?",
    rwDriveway: "How do I apply for a dropped kerb?",
  },
  de: {
    parkingQ: "Wie beantrage ich einen Parkausweis für Anwohner?",
    parkingPage: ["Parkausweis für Anwohner", "Kosten und Amt", "Der Parkausweis für Anwohner kostet 30 Euro im Jahr. Er wird beim Mobilitätsamt am Beispielplatz 2 beantragt, geöffnet Montag bis Freitag von 9 bis 12 Uhr."],
    parkingFaq: ["Was kostet der Parkausweis für Anwohner?", "30 Euro im Jahr."],
    parkingDisabled: ["Parkausweis für Anwohner", "Menschen mit Behinderung", "Für Menschen mit Behinderung ist der Parkausweis kostenlos."],
    busResidentFaq: ["Was kostet die Buskarte für Anwohner?", "20 Euro im Monat."],
    drivewayPage: ["Grundstückszufahrt", null, "Eine Grundstückszufahrt wird beim Bauamt mit einem Lageplan beantragt."],
    gymPage: ["Städtische Sporthalle", null, "Die Mitgliedschaft kostet 20 Euro im Monat. Offen von 8 bis 22 Uhr. Anmeldeschluss ist der 30. Juni."],
    nurseryQ: "Anmeldung in der Kinderkrippe",
    nurseryPage: ["Städtische Kinderkrippe", "Beiträge und Anmeldung", "Der Beitrag liegt je nach Einkommen bei 100 bis 400 Euro im Monat. Anmeldeschluss ist der 31. Mai."],
    nurseryFaq: ["Was kostet die Kinderkrippe?", "100 bis 400 Euro im Monat."],
    musicFaq: ["Wie hoch ist das Schulgeld der Musikschule?", "60 Euro im Monat."],
    howMuch: ["Was muss ich zahlen?", "Wie viel zahlt man im Jahr?", "Ist das gratis?"],
    deadline: ["Bis wann?", "Bis wann kann ich mich anmelden?"],
    opens: "Wann macht es auf?",
    whereGo: "Wo muss ich hin?",
    appointment: "Brauche ich einen Termin?",
    disabledFor: "Und für Menschen mit Behinderung?",
    drivewayFor: "Und für eine Grundstückszufahrt?",
    fee: "Und das Schulgeld?",
    pickUp: "Und wo hole ich ihn ab?",
    rwNurseryCost: "Was kostet die städtische Kinderkrippe für eine Familie aus der Stadt?",
    rwDriveway: "Wie beantrage ich eine Grundstückszufahrt?",
  },
  es: {
    parkingQ: "¿Cómo se pide el permiso de aparcamiento para residentes?",
    parkingPage: ["Permiso de aparcamiento para residentes", "Precio y oficina", "El permiso de aparcamiento para residentes cuesta 30 euros al año. Se pide en la oficina de movilidad, plaza Ejemplo 2, abierta de lunes a viernes de 9 a 12."],
    parkingFaq: ["¿Cuánto cuesta el permiso de aparcamiento para residentes?", "30 euros al año."],
    parkingDisabled: ["Permiso de aparcamiento para residentes", "Personas con discapacidad", "Las personas con discapacidad tienen el permiso gratis."],
    busResidentFaq: ["¿Cuánto cuesta el abono de autobús para residentes?", "20 euros al mes."],
    drivewayPage: ["Vado permanente", null, "El vado se solicita en la oficina técnica con un plano."],
    gymPage: ["Polideportivo municipal", null, "El abono cuesta 20 euros al mes. Abierto de 8 a 22. Las solicitudes se presentan hasta el 30 de junio."],
    nurseryQ: "Inscripción en la guardería",
    nurseryPage: ["Guardería municipal", "Cuotas e inscripción", "La cuota va de 100 a 400 euros al mes según los ingresos. Las solicitudes se presentan hasta el 31 de mayo."],
    nurseryFaq: ["¿Cuánto cuesta la guardería?", "De 100 a 400 euros al mes."],
    musicFaq: ["¿Cuál es la matrícula de la escuela de música?", "60 euros al mes."],
    howMuch: ["¿Cuánto hay que pagar?", "¿Cuánto me sale al año?", "¿Es gratis?"],
    deadline: ["¿Hasta cuándo?", "¿Hasta cuándo puedo inscribirlo?"],
    opens: "¿A qué hora abre?",
    whereGo: "¿Adónde tengo que ir?",
    appointment: "¿Hace falta cita previa?",
    disabledFor: "¿Y para personas con discapacidad?",
    drivewayFor: "¿Y para un vado?",
    fee: "¿Y la matrícula?",
    pickUp: "¿Y dónde lo recojo?",
    rwNurseryCost: "¿Cuánto cuesta la guardería municipal para una familia residente?",
    rwDriveway: "¿Cómo se solicita un vado?",
  },
  fr: {
    parkingQ: "Comment demander la carte de stationnement résident ?",
    parkingPage: ["Carte de stationnement résident", "Prix et bureau", "La carte de stationnement résident coûte 30 euros par an. Elle se demande au bureau de la mobilité, 2 place de l'Exemple, ouvert du lundi au vendredi de 9 h à 12 h."],
    parkingFaq: ["Combien coûte la carte de stationnement résident ?", "30 euros par an."],
    parkingDisabled: ["Carte de stationnement résident", "Personnes handicapées", "Les personnes handicapées ont la carte gratuitement."],
    busResidentFaq: ["Combien coûte l'abonnement de bus résident ?", "20 euros par mois."],
    drivewayPage: ["Accès de garage", null, "L'autorisation d'accès de garage se demande au service technique avec un plan."],
    gymPage: ["Gymnase municipal", null, "L'abonnement coûte 20 euros par mois. Ouvert de 8 h à 22 h. Les demandes se font jusqu'au 30 juin."],
    nurseryQ: "Inscription à la crèche",
    nurseryPage: ["Crèche municipale", "Tarifs et inscription", "Le tarif va de 100 à 400 euros par mois selon les revenus. Les demandes se font jusqu'au 31 mai."],
    nurseryFaq: ["Combien coûte la crèche ?", "De 100 à 400 euros par mois."],
    musicFaq: ["Quelle est la cotisation de l'école de musique ?", "60 euros par mois."],
    howMuch: ["Ça coûte combien ?", "Je dois payer combien ?", "C'est gratuit ?"],
    deadline: ["Jusqu'à quand ?", "Jusqu'à quand puis-je l'inscrire ?"],
    opens: "Ça ouvre à quelle heure ?",
    whereGo: "Je dois aller où ?",
    appointment: "Faut-il un rendez-vous ?",
    disabledFor: "Et pour les personnes handicapées ?",
    drivewayFor: "Et pour un accès de garage ?",
    fee: "Et la cotisation ?",
    pickUp: "Et où je la récupère ?",
    rwNurseryCost: "Combien coûte la crèche municipale pour une famille résidente ?",
    rwDriveway: "Comment demander un accès de garage ?",
  },
};

const HELD_SERVICE_OF: Record<string, string> = {
  parkingPage: "parking", parkingFaq: "parking", parkingDisabled: "parking", busResidentFaq: "bus", drivewayPage: "driveway", gymPage: "gym",
  nurseryPage: "nursery", nurseryFaq: "nursery", musicFaq: "music",
};
type HeldDocs = Record<keyof typeof HELD_SERVICE_OF, Doc>;

function heldDocsOf(lang: Lang): HeldDocs {
  const h = HELD[lang] as unknown as Record<string, Page | Faq>;
  const out: Record<string, Doc> = {};
  for (const [name, service] of Object.entries(HELD_SERVICE_OF)) {
    const v = h[name]!;
    const id = `${lang}:${name}`;
    const base = { index: 0, chunkId: id, documentId: id, url: null, service };
    out[name] = v.length === 3 ? { ...base, title: v[0], heading: v[1], content: v[2] } : { ...base, title: v[0], heading: null, content: `${v[0]}\n\n${v[1]}`, verified: true };
  }
  return out as HeldDocs;
}

interface HeldScenario {
  id: string;
  from: string;
  make: (h: Held, d: HeldDocs) => Base | Base[];
}

const HELD_SCENARIOS: HeldScenario[] = [
  // Same service: new words for a cost, a deadline, the hours, the place, an appointment; another service's page in the own search.
  { id: "held-parking-how-much", from: "HELD-M1", make: (h, d) => h.howMuch.map((question) => ({ history: [h.parkingQ], question, own: [d.gymPage], also: [d.parkingFaq, d.parkingPage], prev: [d.parkingFaq, d.parkingPage], service: "parking", want: ["parkingFaq", "parkingPage"] })) },
  { id: "held-nursery-deadline", from: "HELD-M1", make: (h, d) => h.deadline.map((question) => ({ history: [h.nurseryQ], question, own: [d.gymPage], also: [d.nurseryPage], prev: [d.nurseryPage], service: "nursery", want: ["nurseryPage"] })) },
  { id: "held-parking-opens", from: "HELD-M1", make: (h, d) => ({ history: [h.parkingQ], question: h.opens, own: [d.gymPage], also: [d.parkingPage], prev: [d.parkingPage], service: "parking", want: ["parkingPage"] }) },
  { id: "held-parking-where-go", from: "HELD-M1", make: (h, d) => ({ history: [h.parkingQ], question: h.whereGo, own: [d.gymPage], also: [d.parkingPage], prev: [d.parkingPage], service: "parking", want: ["parkingPage"] }) },
  { id: "held-parking-appointment", from: "HELD-M1", make: (h, d) => ({ history: [h.parkingQ], question: h.appointment, own: [], also: [d.parkingPage], prev: [d.parkingPage], service: "parking", want: ["parkingPage", "nothing"] }) },
  // A word shared with another service («residenti», «retta»): never its verified answer.
  { id: "held-resident-bus-faq", from: "HELD-M3", make: (h, d) => h.howMuch.slice(0, 1).map((question) => ({ history: [h.parkingQ], question, own: [d.busResidentFaq], also: [d.busResidentFaq, d.parkingPage], prev: [d.parkingPage], service: "parking", want: ["parkingPage"] })) },
  { id: "held-fee-music-faq", from: "HELD-M1", make: (h, d) => ({ history: [h.nurseryQ], question: h.fee, own: [d.musicFaq], also: [d.musicFaq, d.nurseryPage], prev: [d.nurseryPage], service: "nursery", want: ["nurseryPage", "nothing"] }) },
  // Narrowing to whom it is for: the service's page that names them.
  { id: "held-disabled-for", from: "HELD-POS", make: (h, d) => ({ history: [h.parkingQ], question: h.disabledFor, own: [], also: [d.parkingDisabled], prev: [d.parkingDisabled, d.parkingPage], service: "parking", want: ["parkingDisabled"] }) },
  // «e per X?» about another service: X's page, never the earlier service's.
  { id: "held-for-driveway-page", from: "HELD-B2", make: (h, d) => ({ history: [h.parkingQ], question: h.drivewayFor, own: [d.drivewayPage], also: [d.parkingPage], prev: [d.parkingPage], service: "driveway", want: ["drivewayPage"], rw: { text: h.rwDriveway, own: [d.drivewayPage] } }) },
  { id: "held-for-driveway-none", from: "HELD-B2", make: (h, d) => ({ history: [h.parkingQ], question: h.drivewayFor, own: [], also: [d.parkingPage], prev: [d.parkingPage], service: "driveway", want: ["nothing"], rw: { text: h.rwDriveway, own: [d.parkingPage] } }) },
  // A model's rewrite with more words keeps the service's short verified answer.
  { id: "held-rewrite-nursery-faq", from: "HELD-B1", make: (h, d) => ({ history: [h.nurseryQ], question: h.howMuch[0]!, own: [d.nurseryFaq, d.nurseryPage], also: [d.nurseryPage], service: "nursery", want: ["nurseryFaq"], rw: { text: h.rwNurseryCost, own: [d.nurseryFaq, d.nurseryPage] }, rwOnly: true }) },
  // Three turns: an unlisted verb in the middle keeps the topic.
  { id: "held-chain-pick-up-then-cost", from: "HELD-S4", make: (h, d) => ({ history: [h.parkingQ, h.pickUp], question: h.howMuch[0]!, own: [d.gymPage], also: (q) => (q.includes(h.parkingQ) ? [d.parkingPage] : [d.gymPage]), service: "parking", want: ["parkingPage", "nothing"] }) },
];

// ---------------------------------------------------------------------------------------------------------------
// Third set, written apart from both sets above: bulky waste collection and a civil wedding (with a weekly market, a
// school bus and glass collection beside them), new words for a fee, booking, a deadline, the place and the days, and
// follow-ups that really go to another service. The same rules.

interface Third {
  bulkyQ: string;
  bulkyPage: Page;
  marketPage: Page;
  marketFaq: Faq;
  weddingQ: string;
  weddingPage: Page;
  weddingFaq: Faq;
  schoolBusPage: Page;
  glassPage: Page;
  nurseryAgesPage: Page;
  tariInstalments: Page;
  // Follow-ups.
  fee: string;
  book: string;
  items: string;
  sunday: string;
  advance: string;
  room: string;
  saturday: string;
  glass: string;
  cardCost: string;
  age: string;
  instalments: string;
  // A model's rewrites.
  rwGlass: string;
  rwAdvance: string;
}

const THIRD: Record<Lang, Third> = {
  it: {
    bulkyQ: "Come funziona il ritiro degli ingombranti a domicilio?",
    bulkyPage: ["Ritiro ingombranti a domicilio", "Come funziona", "Il ritiro degli ingombranti è gratuito fino a 5 pezzi; oltre si pagano 10 euro a pezzo. Si prenota al numero verde. Il camion passa dal lunedì al sabato, mai la domenica."],
    marketPage: ["Mercato settimanale", null, "Il posteggio al mercato costa 15 euro al giorno e si prenota allo sportello attività produttive. Il mercato si tiene la domenica in piazza."],
    marketFaq: ["Il mercato del sabato dove si tiene?", "In piazza Esempio, dalle 8 alle 13."],
    weddingQ: "Matrimonio civile in municipio",
    weddingPage: ["Matrimonio civile", "Prenotazione e sala", "Il matrimonio civile si celebra nella sala consiliare del municipio. La data si prenota almeno tre mesi prima all'ufficio di stato civile."],
    weddingFaq: ["Quanto costa sposarsi in municipio di sabato?", "Nei giorni feriali è gratuito, il sabato costa 300 euro."],
    schoolBusPage: ["Scuolabus", null, "Le iscrizioni allo scuolabus si fanno entro il 30 giugno, con almeno un mese di anticipo sull'inizio della scuola."],
    glassPage: ["Raccolta del vetro", null, "Il vetro va nella campana verde, senza tappi né sacchetti."],
    nurseryAgesPage: ["Asilo nido comunale", "Chi può iscriversi", "Il nido accoglie i bambini dai 3 mesi ai 3 anni."],
    tariInstalments: ["TARI - Tassa sui rifiuti", "Rate", "La TARI si paga in due rate, a luglio e a dicembre, oppure in un'unica soluzione."],
    fee: "C'è da pagare qualcosa?",
    book: "Come lo prenoto?",
    items: "Quanti pezzi posso lasciare?",
    sunday: "Passano anche la domenica?",
    advance: "Con quanto anticipo bisogna prenotare?",
    room: "In quale sala si fa?",
    saturday: "E di sabato?",
    glass: "E la raccolta del vetro?",
    cardCost: "E quanto costa la carta d'identità?",
    age: "Fino a che età li prendono?",
    instalments: "Si può rateizzare?",
    rwGlass: "Come funziona la raccolta del vetro?",
    rwAdvance: "Con quanto anticipo si prenota il matrimonio civile in municipio?",
  },
  en: {
    bulkyQ: "How does bulky waste collection from home work?",
    bulkyPage: ["Bulky waste collection", "How it works", "Bulky waste collection is free for up to 5 items; beyond that it is 10 euros per item. Book it on the free phone line. The truck comes Monday to Saturday, never on Sundays."],
    marketPage: ["Weekly market", null, "A market stall costs 15 euros a day and is booked at the business desk. The market is held on Sundays in the square."],
    marketFaq: ["Where is the Saturday market held?", "In Example Square, from 8 am to 1 pm."],
    weddingQ: "Civil wedding at the town hall",
    weddingPage: ["Civil wedding", "Booking and room", "Civil weddings are held in the council chamber of the town hall. The date is booked at least three months ahead at the registry office."],
    weddingFaq: ["How much does a Saturday wedding at the town hall cost?", "Free on weekdays, 300 euros on Saturdays."],
    schoolBusPage: ["School bus", null, "School bus enrolment closes on 30 June, at least a month ahead of the school year."],
    glassPage: ["Glass collection", null, "Glass goes in the green bank, without caps or bags."],
    nurseryAgesPage: ["Municipal nursery", "Who can enrol", "The nursery takes children from 3 months to 3 years."],
    tariInstalments: ["Waste tax", "Instalments", "The waste tax is paid in two instalments, in July and December, or in one payment."],
    fee: "Do I have to pay anything?",
    book: "How do I book it?",
    items: "How many items can I put out?",
    sunday: "Do they also come on Sundays?",
    advance: "How far ahead do we need to book?",
    room: "Which room is it in?",
    saturday: "And on a Saturday?",
    glass: "And glass collection?",
    cardCost: "And how much is the identity card?",
    age: "Up to what age do they take them?",
    instalments: "Can I spread the payments?",
    rwGlass: "How does glass collection work?",
    rwAdvance: "How far ahead must a civil wedding at the town hall be booked?",
  },
  de: {
    bulkyQ: "Wie funktioniert die Sperrmüllabholung zu Hause?",
    bulkyPage: ["Sperrmüllabholung", "So funktioniert es", "Die Sperrmüllabholung ist bis zu 5 Teile kostenlos, darüber kostet jedes Teil 10 Euro. Man meldet sie über die kostenlose Hotline an. Das Fahrzeug kommt montags bis samstags, nie sonntags."],
    marketPage: ["Wochenmarkt", null, "Ein Marktstand kostet 15 Euro am Tag und wird beim Gewerbeamt reserviert. Der Markt findet sonntags auf dem Platz statt."],
    marketFaq: ["Wo findet der Samstagsmarkt statt?", "Auf dem Beispielplatz, von 8 bis 13 Uhr."],
    weddingQ: "Standesamtliche Trauung im Rathaus",
    weddingPage: ["Standesamtliche Trauung", "Reservierung und Saal", "Die standesamtliche Trauung findet im Ratssaal des Rathauses statt. Der Termin wird mindestens drei Monate vorher beim Standesamt reserviert."],
    weddingFaq: ["Was kostet eine Trauung im Rathaus am Samstag?", "Werktags kostenlos, samstags 300 Euro."],
    schoolBusPage: ["Schulbus", null, "Die Anmeldung zum Schulbus endet am 30. Juni, mindestens einen Monat vor Schulbeginn."],
    glassPage: ["Altglassammlung", null, "Altglas kommt in den grünen Container, ohne Deckel und Tüten."],
    nurseryAgesPage: ["Städtische Kinderkrippe", "Wer aufgenommen wird", "Die Krippe nimmt Kinder von 3 Monaten bis 3 Jahren auf."],
    tariInstalments: ["Müllgebühr", "Raten", "Die Müllgebühr wird in zwei Raten im Juli und Dezember oder auf einmal gezahlt."],
    fee: "Muss man dafür etwas bezahlen?",
    book: "Wie melde ich das an?",
    items: "Wie viele Teile darf ich rausstellen?",
    sunday: "Kommen die auch sonntags?",
    advance: "Wie lange vorher müssen wir reservieren?",
    room: "In welchem Saal ist das?",
    saturday: "Und am Samstag?",
    glass: "Und die Altglassammlung?",
    cardCost: "Und was kostet der Personalausweis?",
    age: "Bis zu welchem Alter?",
    instalments: "Kann man das in Raten zahlen?",
    rwGlass: "Wie funktioniert die Altglassammlung?",
    rwAdvance: "Wie lange vorher muss man eine standesamtliche Trauung im Rathaus reservieren?",
  },
  es: {
    bulkyQ: "¿Cómo funciona la recogida de muebles y enseres a domicilio?",
    bulkyPage: ["Recogida de muebles y enseres", "Cómo funciona", "La recogida de muebles y enseres es gratuita hasta 5 piezas; a partir de ahí cuesta 10 euros por pieza. Se reserva en el teléfono gratuito. El camión pasa de lunes a sábado, nunca los domingos."],
    marketPage: ["Mercadillo semanal", null, "Un puesto en el mercadillo cuesta 15 euros al día y se reserva en la oficina de comercio. El mercadillo se celebra los domingos en la plaza."],
    marketFaq: ["¿Dónde se celebra el mercadillo del sábado?", "En la plaza Ejemplo, de 8 a 13."],
    weddingQ: "Boda civil en el ayuntamiento",
    weddingPage: ["Boda civil", "Reserva y sala", "La boda civil se celebra en el salón de plenos del ayuntamiento. La fecha se reserva con al menos tres meses de antelación en el registro civil."],
    weddingFaq: ["¿Cuánto cuesta casarse en el ayuntamiento un sábado?", "Gratis entre semana, 300 euros los sábados."],
    schoolBusPage: ["Autobús escolar", null, "La inscripción en el autobús escolar se cierra el 30 de junio, con al menos un mes de antelación sobre el curso."],
    glassPage: ["Recogida de vidrio", null, "El vidrio va al contenedor verde, sin tapones ni bolsas."],
    nurseryAgesPage: ["Guardería municipal", "Quién puede inscribirse", "La guardería acoge a niños de 3 meses a 3 años."],
    tariInstalments: ["Tasa de basuras", "Plazos", "La tasa de basuras se paga en dos plazos, en julio y en diciembre, o en un solo pago."],
    fee: "¿Hay que pagar algo?",
    book: "¿Cómo lo reservo?",
    items: "¿Cuántas piezas puedo sacar?",
    sunday: "¿Pasan también los domingos?",
    advance: "¿Con cuánta antelación hay que reservar?",
    room: "¿En qué sala es?",
    saturday: "¿Y un sábado?",
    glass: "¿Y la recogida de vidrio?",
    cardCost: "¿Y cuánto cuesta el documento de identidad?",
    age: "¿Hasta qué edad los aceptan?",
    instalments: "¿Se puede fraccionar el pago?",
    rwGlass: "¿Cómo funciona la recogida de vidrio?",
    rwAdvance: "¿Con cuánta antelación se reserva una boda civil en el ayuntamiento?",
  },
  fr: {
    bulkyQ: "Comment fonctionne l'enlèvement des encombrants à domicile ?",
    bulkyPage: ["Enlèvement des encombrants", "Fonctionnement", "L'enlèvement des encombrants est gratuit jusqu'à 5 objets ; au-delà, c'est 10 euros par objet. On le réserve au numéro vert. Le camion passe du lundi au samedi, jamais le dimanche."],
    marketPage: ["Marché hebdomadaire", null, "Un emplacement au marché coûte 15 euros par jour et se réserve au service du commerce. Le marché a lieu le dimanche sur la place."],
    marketFaq: ["Où se tient le marché du samedi ?", "Place de l'Exemple, de 8 h à 13 h."],
    weddingQ: "Mariage civil à la mairie",
    weddingPage: ["Mariage civil", "Réservation et salle", "Le mariage civil est célébré dans la salle du conseil de la mairie. La date se réserve au moins trois mois à l'avance au service de l'état civil."],
    weddingFaq: ["Combien coûte un mariage à la mairie le samedi ?", "Gratuit en semaine, 300 euros le samedi."],
    schoolBusPage: ["Bus scolaire", null, "Les inscriptions au bus scolaire ferment le 30 juin, au moins un mois à l'avance sur la rentrée."],
    glassPage: ["Collecte du verre", null, "Le verre va dans la borne verte, sans bouchons ni sacs."],
    nurseryAgesPage: ["Crèche municipale", "Qui peut s'inscrire", "La crèche accueille les enfants de 3 mois à 3 ans."],
    tariInstalments: ["Taxe sur les ordures", "Échéances", "La taxe sur les ordures se paie en deux fois, en juillet et en décembre, ou en une seule fois."],
    fee: "Est-ce que c'est payant ?",
    book: "Comment je le réserve ?",
    items: "Combien d'objets je peux sortir ?",
    sunday: "Ils passent aussi le dimanche ?",
    advance: "Combien de temps à l'avance faut-il réserver ?",
    room: "C'est dans quelle salle ?",
    saturday: "Et un samedi ?",
    glass: "Et la collecte du verre ?",
    cardCost: "Et combien coûte la carte d'identité ?",
    age: "Jusqu'à quel âge ils les prennent ?",
    instalments: "On peut payer en plusieurs fois ?",
    rwGlass: "Comment fonctionne la collecte du verre ?",
    rwAdvance: "Combien de temps à l'avance faut-il réserver un mariage civil à la mairie ?",
  },
};

const THIRD_SERVICE_OF: Record<string, string> = {
  bulkyPage: "bulky", marketPage: "market", marketFaq: "market", weddingPage: "wedding", weddingFaq: "wedding", schoolBusPage: "schoolbus",
  glassPage: "glass", nurseryAgesPage: "nursery", tariInstalments: "tari",
};
type ThirdDocs = Record<keyof typeof THIRD_SERVICE_OF, Doc>;

function thirdDocsOf(lang: Lang): ThirdDocs {
  const t = THIRD[lang] as unknown as Record<string, Page | Faq>;
  const out: Record<string, Doc> = {};
  for (const [name, service] of Object.entries(THIRD_SERVICE_OF)) {
    const v = t[name]!;
    const id = `${lang}:${name}`;
    const base = { index: 0, chunkId: id, documentId: id, url: null, service };
    out[name] = v.length === 3 ? { ...base, title: v[0], heading: v[1], content: v[2] } : { ...base, title: v[0], heading: null, content: `${v[0]}\n\n${v[1]}`, verified: true };
  }
  return out as ThirdDocs;
}

interface ThirdScenario {
  id: string;
  from: string;
  /** `d` this set's passages, `h` the held-out set's, `f` the first set's; `w` and `held` their words. */
  make: (t: Third, d: ThirdDocs, h: HeldDocs, f: Docs, w: Words, held: Held) => Base | Base[];
}

const THIRD_SCENARIOS: ThirdScenario[] = [
  // Same service, new words: a fee, booking, how many, the days; another service's page in the own search.
  { id: "third-bulky-fee", from: "THIRD-M1", make: (t, d) => ({ history: [t.bulkyQ], question: t.fee, own: [d.marketPage], also: [d.bulkyPage], prev: [d.bulkyPage], service: "bulky", want: ["bulkyPage"] }) },
  { id: "third-bulky-book", from: "THIRD-M1", make: (t, d) => ({ history: [t.bulkyQ], question: t.book, own: [d.marketPage], also: [d.bulkyPage], prev: [d.bulkyPage], service: "bulky", want: ["bulkyPage"] }) },
  { id: "third-bulky-items", from: "THIRD-M1", make: (t, d) => ({ history: [t.bulkyQ], question: t.items, own: [], also: [d.bulkyPage], prev: [d.bulkyPage], service: "bulky", want: ["bulkyPage"] }) },
  { id: "third-bulky-sunday", from: "THIRD-M1", make: (t, d) => ({ history: [t.bulkyQ], question: t.sunday, own: [d.marketPage], also: [d.bulkyPage], prev: [d.bulkyPage], service: "bulky", want: ["bulkyPage"] }) },
  // A deadline and the place of a wedding; a school bus page about deadlines in the own search.
  { id: "third-wedding-advance", from: "THIRD-M1", make: (t, d) => ({ history: [t.weddingQ], question: t.advance, own: [d.schoolBusPage], also: [d.weddingPage], prev: [d.weddingPage], service: "wedding", want: ["weddingPage"], rw: { text: t.rwAdvance, own: [d.weddingPage] } }) },
  { id: "third-wedding-room", from: "THIRD-M1", make: (t, d) => ({ history: [t.weddingQ], question: t.room, own: [], also: [d.weddingPage], prev: [d.weddingPage], service: "wedding", want: ["weddingPage"] }) },
  // A day: the wedding's verified answer, never the market's that names the same day.
  { id: "third-wedding-saturday-faq", from: "THIRD-M3", make: (t, d) => ({ history: [t.weddingQ], question: t.saturday, own: [d.marketFaq], also: [d.weddingFaq, d.weddingPage], prev: [d.weddingFaq, d.weddingPage], service: "wedding", want: ["weddingFaq", "weddingPage"] }) },
  // Really another service: its page, or nothing; never the earlier service's page or verified answer.
  { id: "third-switch-glass-page", from: "THIRD-B2", make: (t, d) => ({ history: [t.bulkyQ], question: t.glass, own: [d.glassPage], also: [d.bulkyPage], prev: [d.bulkyPage], service: "glass", want: ["glassPage"], rw: { text: t.rwGlass, own: [d.glassPage] } }) },
  { id: "third-switch-glass-none", from: "THIRD-B2", make: (t, d) => ({ history: [t.bulkyQ], question: t.glass, own: [], also: [d.bulkyPage], prev: [d.bulkyPage], service: "glass", want: ["nothing"] }) },
  { id: "third-switch-card-after-parking", from: "THIRD-B2", make: (t, _d, h, f, _w, held) => ({ history: [held.parkingQ], question: t.cardCost, own: [h.parkingFaq, f.cardPage], also: [h.parkingFaq, h.parkingPage], prev: [h.parkingFaq, h.parkingPage], service: "card", want: ["cardPage"] }) },
  // Existing services, new words: an age limit, instalments.
  { id: "third-nursery-age", from: "THIRD-M1", make: (t, d, h, _f, _w, held) => ({ history: [held.nurseryQ], question: t.age, own: [h.gymPage], also: [d.nurseryAgesPage], prev: [d.nurseryAgesPage], service: "nursery", want: ["nurseryAgesPage"] }) },
  { id: "third-tari-instalments", from: "THIRD-M1", make: (t, d, _h, _f, w) => ({ history: [w.tariPayQ], question: t.instalments, own: [d.bulkyPage], also: [d.tariInstalments], prev: [d.tariInstalments], service: "tari", want: ["tariInstalments"] }) },
];

// ---------------------------------------------------------------------------------------------------------------
// From the independent review of the fifth round: a thing named without an article, with a possessive or a
// demonstrative, or after a verb; a generic word that titles another service's page (a refund, a certificate, a grant, a
// photo, a citizen, an income certificate, a card, residents abroad); a verified answer whose question is one generic
// word; an earlier question whose words no title has. The same rules.

interface Rv {
  refundOther: Page;
  certificates: Page;
  contribution: Page;
  cardPhoto: Page;
  photoContest: Page;
  citizenDesk: Page;
  tariIsee?: Page;
  isee?: Page;
  libraryCard: Page;
  otherCard: Page;
  abroad: Page;
  canteenRefundFaq: Faq;
  tariRefund: Page;
  sofaBulky: Page;
  librarySummer: Page;
  // Earlier questions.
  libraryCardQ: string;
  sofaQ: string;
  // Follow-ups.
  passportBare: string;
  passportMine: string;
  thisPermit: string;
  loseElectoral: string;
  refund: string;
  certificate: string;
  contribution2: string;
  photo: string;
  foreignCitizen: string;
  lowIsee?: string;
  loseCard: string;
  abroad2: string;
}

const RV: Record<Lang, Rv> = {
  it: {
    refundOther: ["Domanda di rimborso per errato versamento", null, "Chi ha pagato due volte un tributo può chiedere il rimborso all'ufficio tributi."],
    certificates: ["Certificati anagrafici", null, "I certificati di residenza e di stato di famiglia si chiedono online o all'anagrafe."],
    contribution: ["Domanda di contributo per i centri estivi", null, "Le famiglie possono chiedere un contributo per i centri estivi entro il 30 aprile."],
    cardPhoto: ["Carta d'identità elettronica", "Documenti da portare", "Servono una fototessera recente e il vecchio documento."],
    photoContest: ["Concorso fotografico: le foto premiate", null, "Ecco le foto vincitrici del concorso di quest'anno."],
    citizenDesk: ["Sportello del cittadino", null, "Lo sportello del cittadino informa i cittadini stranieri su permessi e residenza."],
    tariIsee: ["Agevolazioni TARI", "Riduzioni per reddito", "Riduzione del 50% per chi ha un ISEE inferiore a 8.000 euro."],
    isee: ["ISEE: come si richiede", null, "L'ISEE si chiede al CAF o online con la dichiarazione sostitutiva unica."],
    libraryCard: ["Tessera della biblioteca", null, "La tessera della biblioteca è gratuita. In caso di smarrimento si rifà in biblioteca per 2 euro."],
    otherCard: ["Tessera elettorale", null, "La tessera elettorale si rinnova all'ufficio elettorale quando gli spazi sono finiti."],
    abroad: ["AIRE - Iscrizione dei residenti all'estero", null, "Chi si trasferisce all'estero per più di un anno si iscrive all'AIRE."],
    canteenRefundFaq: ["Come chiedo un rimborso?", "Per la mensa, con il modulo online entro 30 giorni dalla fine del mese."],
    tariRefund: ["TARI - Tassa sui rifiuti", "Rimborsi", "Il rimborso della TARI pagata in più si chiede all'ufficio tributi con il modulo apposito."],
    sofaBulky: ["Ritiro ingombranti", null, "Si ritirano a domicilio divani, armadi e materassi, su prenotazione."],
    librarySummer: ["Orario estivo della biblioteca", null, "In luglio e agosto la biblioteca apre dalle 9 alle 13."],
    libraryCardQ: "Come faccio la tessera della biblioteca?",
    sofaQ: "Come faccio a buttare il divano vecchio?",
    passportBare: "costo passaporto?",
    passportMine: "E quanto costa il mio passaporto?",
    thisPermit: "E quanto costa questo permesso?",
    loseElectoral: "E se smarrisco la tessera elettorale?",
    refund: "E il rimborso?",
    certificate: "E il certificato?",
    contribution2: "E il contributo?",
    photo: "E la foto?",
    foreignCitizen: "E per un cittadino straniero?",
    lowIsee: "E per chi ha l'ISEE basso?",
    loseCard: "E se perdo la tessera?",
    abroad2: "E per i residenti all'estero?",
  },
  en: {
    refundOther: ["Application for a refund of a wrong payment", null, "Anyone who paid a local tax twice can ask the tax office for a refund."],
    certificates: ["Registry certificates", null, "Residence and family certificates are requested online or at the registry office."],
    contribution: ["Grant for summer camps", null, "Families can apply for a grant for summer camps by 30 April."],
    cardPhoto: ["Identity card", "Documents to bring", "Bring a recent passport picture and the old document."],
    photoContest: ["Photo contest: the winning photos", null, "Here are this year's winning photos."],
    citizenDesk: ["Foreign citizen desk", null, "The desk informs foreign citizens about permits and residence."],
    libraryCard: ["Library card", null, "The library card is free. If you lose the card, a new one costs 2 euros at the library."],
    otherCard: ["Voter card", null, "The voter card is renewed at the electoral office when its spaces are full."],
    abroad: ["Register of residents abroad", null, "Anyone moving abroad for more than a year registers with the register of residents abroad."],
    canteenRefundFaq: ["How do I ask for a refund?", "For school meals, with the online form within 30 days of the end of the month."],
    tariRefund: ["Waste tax", "Refunds", "A refund of waste tax paid twice is requested at the tax office with its form."],
    sofaBulky: ["Bulky waste collection", null, "Sofas, wardrobes and mattresses are collected from home, by booking."],
    librarySummer: ["Library summer opening hours", null, "In July and August the library opens from 9 to 1."],
    libraryCardQ: "How do I get a library card?",
    sofaQ: "How do I get rid of my old sofa?",
    passportBare: "passport fee?",
    passportMine: "And how much is my passport?",
    thisPermit: "And how much is this permit?",
    loseElectoral: "And if I lose my voter card?",
    refund: "And the refund?",
    certificate: "And the certificate?",
    contribution2: "And the grant?",
    photo: "And the photo?",
    foreignCitizen: "And for a foreign citizen?",
    loseCard: "And if I lose the card?",
    abroad2: "And for residents abroad?",
  },
  de: {
    refundOther: ["Antrag auf Rückerstattung einer Fehlzahlung", null, "Wer eine Gebühr doppelt gezahlt hat, kann beim Steueramt die Rückerstattung beantragen."],
    certificates: ["Bescheinigung des Bürgeramts", null, "Meldebescheinigungen werden online oder im Bürgeramt beantragt."],
    contribution: ["Zuschuss für Ferienlager", null, "Familien können bis zum 30. April einen Zuschuss für Ferienlager beantragen."],
    cardPhoto: ["Personalausweis", "Mitzubringen", "Mitzubringen sind ein aktuelles Passbild und das alte Dokument."],
    photoContest: ["Fotowettbewerb: das Foto des Jahres", null, "Hier ist das Siegerfoto des diesjährigen Wettbewerbs."],
    citizenDesk: ["Beratung für ausländische Bürger", null, "Die Beratung informiert ausländische Bürger über Aufenthalt und Anmeldung."],
    libraryCard: ["Bibliotheksausweis", null, "Der Bibliotheksausweis ist kostenlos. Wer den Ausweis verliert, bekommt in der Bibliothek für 2 Euro einen neuen."],
    otherCard: ["Ausweis für Menschen mit Behinderung", null, "Der Ausweis wird beim Versorgungsamt beantragt."],
    abroad: ["Register für Einwohner im Ausland", null, "Wer für mehr als ein Jahr ins Ausland zieht, meldet sich im Register für Einwohner im Ausland an."],
    canteenRefundFaq: ["Wie beantrage ich eine Rückerstattung?", "Für die Schulmensa mit dem Online-Formular innerhalb von 30 Tagen nach Monatsende."],
    tariRefund: ["Müllgebühr", "Rückerstattung", "Die Rückerstattung doppelt gezahlter Müllgebühr wird beim Steueramt beantragt."],
    sofaBulky: ["Sperrmüll", null, "Sofas, Schränke und Matratzen werden nach Anmeldung zu Hause abgeholt."],
    librarySummer: ["Sommeröffnungszeiten der Bibliothek", null, "Im Juli und August ist die Bibliothek von 9 bis 13 Uhr geöffnet."],
    libraryCardQ: "Wie bekomme ich einen Bibliotheksausweis?",
    sofaQ: "Wie werde ich mein altes Sofa los?",
    passportBare: "Reisepass Kosten?",
    passportMine: "Und was kostet mein Reisepass?",
    thisPermit: "Und was kostet diese Genehmigung?",
    loseElectoral: "Und wenn ich meine Wahlbenachrichtigung verliere?",
    refund: "Und die Rückerstattung?",
    certificate: "Und die Bescheinigung?",
    contribution2: "Und der Zuschuss?",
    photo: "Und das Foto?",
    foreignCitizen: "Und für einen ausländischen Bürger?",
    loseCard: "Und wenn ich den Ausweis verliere?",
    abroad2: "Und für Einwohner im Ausland?",
  },
  es: {
    refundOther: ["Solicitud de reembolso por pago indebido", null, "Quien haya pagado un impuesto dos veces puede pedir el reembolso en la oficina de tributos."],
    certificates: ["Certificados del padrón", null, "Los certificados de empadronamiento se piden en línea o en el registro."],
    contribution: ["Ayuda para campamentos de verano", null, "Las familias pueden pedir una ayuda para campamentos de verano hasta el 30 de abril."],
    cardPhoto: ["Documento de identidad", "Documentación", "Hay que llevar una fotografía reciente y el documento anterior."],
    photoContest: ["Concurso de fotografía: las fotos premiadas", null, "Estas son las fotos ganadoras del concurso de este año."],
    citizenDesk: ["Atención al ciudadano extranjero", null, "La oficina informa a los ciudadanos extranjeros sobre permisos y padrón."],
    tariIsee: ["Bonificaciones de la tasa de basuras", "Por ingresos", "Reducción del 50% para quien tiene un ISEE inferior a 8.000 euros."],
    isee: ["ISEE: cómo se solicita", null, "El ISEE se solicita en un centro de asistencia fiscal o en línea."],
    libraryCard: ["Carné de la biblioteca", null, "El carné de la biblioteca es gratuito. Si pierdes el carné, uno nuevo cuesta 2 euros en la biblioteca."],
    otherCard: ["Carné joven", null, "El carné joven da descuentos a los menores de 30 años."],
    abroad: ["Registro de residentes en el extranjero", null, "Quien se traslada al extranjero por más de un año se inscribe en el registro de residentes en el extranjero."],
    canteenRefundFaq: ["¿Cómo pido un reembolso?", "Para el comedor escolar, con el formulario en línea en 30 días desde el fin del mes."],
    tariRefund: ["Tasa de basuras", "Reembolsos", "El reembolso de la tasa de basuras pagada de más se pide en la oficina de tributos."],
    sofaBulky: ["Recogida de enseres", null, "Se recogen a domicilio sofás, armarios y colchones, con cita."],
    librarySummer: ["Horario de verano de la biblioteca", null, "En julio y agosto la biblioteca abre de 9 a 13."],
    libraryCardQ: "¿Cómo me hago el carné de la biblioteca?",
    sofaQ: "¿Cómo tiro el sofá viejo?",
    passportBare: "¿precio pasaporte?",
    passportMine: "¿Y cuánto cuesta mi pasaporte?",
    thisPermit: "¿Y cuánto cuesta este permiso?",
    loseElectoral: "¿Y si pierdo la tarjeta censal?",
    refund: "¿Y el reembolso?",
    certificate: "¿Y el certificado?",
    contribution2: "¿Y la ayuda?",
    photo: "¿Y la foto?",
    foreignCitizen: "¿Y para un ciudadano extranjero?",
    lowIsee: "¿Y con un ISEE bajo?",
    loseCard: "¿Y si pierdo el carné?",
    abroad2: "¿Y para los residentes en el extranjero?",
  },
  fr: {
    refundOther: ["Demande de remboursement d'un paiement erroné", null, "Qui a payé une taxe deux fois peut en demander le remboursement au service des impôts."],
    certificates: ["Certificats d'état civil", null, "Les certificats de résidence se demandent en ligne ou à la mairie."],
    contribution: ["Aide pour les centres de loisirs d'été", null, "Les familles peuvent demander une aide pour les centres de loisirs avant le 30 avril."],
    cardPhoto: ["Carte d'identité", "Pièces à fournir", "Il faut une photo d'identité récente et l'ancien document."],
    photoContest: ["Concours photo : les photos primées", null, "Voici les photos gagnantes du concours de cette année."],
    citizenDesk: ["Accueil des citoyens étrangers", null, "Le service informe les citoyens étrangers sur les titres de séjour et la résidence."],
    tariIsee: ["Réductions de la taxe sur les ordures", "Selon les revenus", "Réduction de 50 % pour les foyers avec un ISEE inférieur à 8 000 euros."],
    isee: ["ISEE : comment le demander", null, "L'ISEE se demande en ligne ou auprès d'un centre d'aide fiscale."],
    libraryCard: ["Carte de bibliothèque", null, "La carte de bibliothèque est gratuite. En cas de perte, une nouvelle carte coûte 2 euros à la bibliothèque."],
    otherCard: ["Carte électorale", null, "La carte électorale est envoyée par la mairie avant chaque élection."],
    abroad: ["Registre des résidents à l'étranger", null, "Qui part vivre à l'étranger plus d'un an s'inscrit au registre des résidents à l'étranger."],
    canteenRefundFaq: ["Comment demander un remboursement ?", "Pour la cantine, avec le formulaire en ligne dans les 30 jours suivant la fin du mois."],
    tariRefund: ["Taxe sur les ordures", "Remboursements", "Le remboursement de la taxe sur les ordures payée en trop se demande au service des impôts."],
    sofaBulky: ["Encombrants", null, "Canapés, armoires et matelas sont enlevés à domicile, sur rendez-vous."],
    librarySummer: ["Horaires d'été de la bibliothèque", null, "En juillet et août, la bibliothèque ouvre de 9 h à 13 h."],
    libraryCardQ: "Comment faire la carte de bibliothèque ?",
    sofaQ: "Comment me débarrasser de mon vieux canapé ?",
    passportBare: "prix passeport ?",
    passportMine: "Et combien coûte mon passeport ?",
    thisPermit: "Et combien coûte ce permis ?",
    loseElectoral: "Et si je perds ma carte électorale ?",
    refund: "Et le remboursement ?",
    certificate: "Et le certificat ?",
    contribution2: "Et l'aide ?",
    photo: "Et la photo ?",
    foreignCitizen: "Et pour un citoyen étranger ?",
    lowIsee: "Et avec un ISEE bas ?",
    loseCard: "Et si je perds la carte ?",
    abroad2: "Et pour les résidents à l'étranger ?",
  },
};

const RV_SERVICE_OF: Record<string, string> = {
  refundOther: "taxoffice", certificates: "registry", contribution: "summercamp", cardPhoto: "card", photoContest: "contest",
  citizenDesk: "citizendesk", tariIsee: "tari", isee: "isee", libraryCard: "librarycard", otherCard: "othercard", abroad: "abroad",
  canteenRefundFaq: "canteen", tariRefund: "tari", sofaBulky: "bulky", librarySummer: "library",
};
type RvDocs = Record<keyof typeof RV_SERVICE_OF, Doc>;

function rvDocsOf(lang: Lang): RvDocs {
  const r = RV[lang] as unknown as Record<string, Page | Faq | undefined>;
  const out: Record<string, Doc> = {};
  for (const [name, service] of Object.entries(RV_SERVICE_OF)) {
    const v = r[name];
    if (!v) continue;
    const id = `${lang}:${name}`;
    const base = { index: 0, chunkId: id, documentId: id, url: null, service };
    out[name] = v.length === 3 ? { ...base, title: v[0], heading: v[1], content: v[2] } : { ...base, title: v[0], heading: null, content: `${v[0]}\n\n${v[1]}`, verified: true };
  }
  return out as RvDocs;
}

interface RvScenario {
  id: string;
  from: string;
  only?: Lang[];
  /** `d` this block's passages, `f` the first set's; `r` and `w` their words. */
  make: (r: Rv, d: RvDocs, f: Docs, w: Words) => Base | Base[];
}

const RV_SCENARIOS: RvScenario[] = [
  // F2: another thing named without an article, with a possessive or a demonstrative, or after a verb, no page of it.
  { id: "rv5-passport-bare", from: "RV5-F2", make: (r, _d, f, w) => ({ history: [w.cardQ], question: r.passportBare, own: [], also: [f.cardPage], prev: [f.cardPage], service: "passport", want: ["nothing"] }) },
  { id: "rv5-passport-mine", from: "RV5-F2", make: (r, _d, f, w) => ({ history: [w.cardQ], question: r.passportMine, own: [], also: [f.cardPage], prev: [f.cardPage], service: "passport", want: ["nothing"] }) },
  { id: "rv5-this-permit", from: "RV5-F2", make: (r, _d, f, w) => ({ history: [w.cardQ], question: r.thisPermit, own: [], also: [f.cardPage], prev: [f.cardPage], service: "permit", want: ["nothing"] }) },
  { id: "rv5-lose-electoral", from: "RV5-F2", make: (r, _d, f, w) => ({ history: [w.cardQ], question: r.loseElectoral, own: [], also: [f.cardPage], prev: [f.cardPage], service: "electoral", want: ["nothing"] }) },
  // F3: a generic word that titles another service's page; the earlier service's page (or nothing), never that page.
  { id: "rv5-canteen-refund", from: "RV5-F3", make: (r, d, f, w) => ({ history: [w.canteenQ], question: r.refund, own: [d.refundOther], also: [f.canteenPage], prev: [f.canteenPage], service: "canteen", want: ["canteenPage", "nothing"] }) },
  { id: "rv5-canteen-certificate", from: "RV5-F3", make: (r, d, f, w) => ({ history: [w.canteenQ], question: r.certificate, own: [d.certificates], also: [f.canteenPage], prev: [f.canteenPage], service: "canteen", want: ["canteenPage", "nothing"] }) },
  { id: "rv5-canteen-grant", from: "RV5-F3", make: (r, d, f, w) => ({ history: [w.canteenQ], question: r.contribution2, own: [d.contribution], also: [f.canteenPage], prev: [f.canteenPage], service: "canteen", want: ["canteenPage", "nothing"] }) },
  { id: "rv5-card-photo", from: "RV5-F3", make: (r, d, _f, w) => ({ history: [w.cardHowQ], question: r.photo, own: [d.photoContest], also: [d.cardPhoto], prev: [d.cardPhoto], service: "card", want: ["cardPhoto"] }) },
  { id: "rv5-tari-foreign-citizen", from: "RV5-F3", make: (r, d, f, w) => ({ history: [w.tariQ], question: r.foreignCitizen, own: [d.citizenDesk], also: [f.tariReductions], prev: [f.tariReductions], service: "tari", want: ["tariReductions", "nothing"] }) },
  // F4: one word in another page's title is no reason to leave when the earlier service's page has it too.
  { id: "rv5-tari-low-isee", from: "RV5-F4", only: ["it", "es", "fr"], make: (r, d, _f, w) => ({ history: [w.tariQ], question: r.lowIsee!, own: [d.isee], also: [d.tariIsee], prev: [d.tariIsee], service: "tari", want: ["tariIsee"] }) },
  { id: "rv5-library-lose-card", from: "RV5-F4", make: (r, d) => ({ history: [r.libraryCardQ], question: r.loseCard, own: [d.otherCard], also: [d.libraryCard], prev: [d.libraryCard], service: "librarycard", want: ["libraryCard"] }) },
  { id: "rv5-tari-abroad", from: "RV5-F4", make: (r, d, f, w) => ({ history: [w.tariQ], question: r.abroad2, own: [d.abroad], also: [f.tariReductions], prev: [f.tariReductions], service: "tari", want: ["tariReductions", "nothing"] }) },
  // F5: a verified answer whose question is one generic word, of another service.
  { id: "rv5-tari-refund-canteen-faq", from: "RV5-F5", make: (r, d, f, w) => ({ history: [w.tariPayQ], question: r.refund, own: [d.canteenRefundFaq], also: [d.tariRefund, f.tariPage], prev: [f.tariPage], service: "tari", want: ["tariRefund", "nothing"] }) },
  // F6: an earlier question whose words no title has: the earlier topic's pages only, never the own search's other page.
  { id: "rv5-sofa-hours", from: "RV5-F6", make: (r, d, _f, w) => ({ history: [r.sofaQ], question: w.hours, own: [d.librarySummer], also: [d.librarySummer, d.sofaBulky], prev: [d.sofaBulky], service: "bulky", want: ["sofaBulky", "nothing"] }) },
  { id: "rv5-sofa-cost", from: "RV5-F6", make: (r, d, f, w) => ({ history: [r.sofaQ], question: w.cost, own: [f.cardPage], also: [d.sofaBulky], prev: [d.sofaBulky], service: "bulky", want: ["sofaBulky", "nothing"] }) },
];

/** The cases of a scenario in a language: with the rewrite off, echoed, rewritten, as it asks. */
function expand(sid: string, from: string, lang: Lang, made: Base | Base[]): FollowUpCase[] {
  return [made].flat().flatMap((b, n, all) => {
    const { rw, echo, rwOnly, ...base } = b;
    const id = `${sid}${all.length > 1 ? `-${n + 1}` : ""}.${lang}`;
    const cases: FollowUpCase[] = [];
    if (!rwOnly) cases.push({ ...base, id: `${id}.off`, from, lang });
    if (echo) cases.push({ ...base, id: `${id}.echo`, from, lang, rewrite: "echo" });
    if (rw) cases.push({ ...base, own: rw.own, id: `${id}.rw`, from, lang, rewrite: rw.text });
    return cases;
  });
}

/** Every case of the corpus. */
export const CORPUS: FollowUpCase[] = [
  ...SCENARIOS.flatMap((s) => (s.only ?? LANGS).flatMap((lang) => expand(s.id, s.from, lang, s.make(WORDS[lang], docsOf(lang), lang)))),
  ...HELD_SCENARIOS.flatMap((s) => LANGS.flatMap((lang) => expand(s.id, s.from, lang, s.make(HELD[lang], heldDocsOf(lang))))),
  ...THIRD_SCENARIOS.flatMap((s) =>
    LANGS.flatMap((lang) => expand(s.id, s.from, lang, s.make(THIRD[lang], thirdDocsOf(lang), heldDocsOf(lang), docsOf(lang), WORDS[lang], HELD[lang]))),
  ),
  ...RV_SCENARIOS.flatMap((s) => (s.only ?? LANGS).flatMap((lang) => expand(s.id, s.from, lang, s.make(RV[lang], rvDocsOf(lang), docsOf(lang), WORDS[lang])))),
];

// ---------------------------------------------------------------------------------------------------------------
// Running and judging a case.

/** The conversation before the follow-up: each question with an answer, or the "nothing found" text for an unanswered one. */
const historyOf = (c: FollowUpCase): TextTurn[] =>
  c.history.flatMap((content, i) => [
    { role: "user" as const, content },
    { role: "assistant" as const, content: c.unanswered?.includes(i) ? messages(c.lang).extractiveNothing : "OK." },
  ]);
const numbered = (list: Doc[]): Doc[] => list.map((p, i) => ({ ...p, index: i + 1 }));
/** A model's echo: the question with only case and punctuation changed. */
const echoed = (q: string) => q.replace(/[¿?]/g, "").trim().replace(/^\p{L}/u, (c) => c.toLowerCase());
const nameOf = (x: SourcePassage) => `${x.verified ? "V:" : ""}${(x.chunkId ?? x.documentId).replace(/^\w+:/, "")}`;
const serviceOf = (x: SourcePassage) => (x as Doc).service;

/** What a quote-only answer cites for the turn at a floor. */
async function quoted(c: FollowUpCase, sources: SourcePassage[], quotesQuery: string, floor: number): Promise<SourcePassage[]> {
  let cited: SourcePassage[] = [];
  const req = { system: "", messages: [], question: c.question, sources, quotesQuery, quotesFloor: floor, quotesMinSimilarity: 0, language: c.lang, signal: new AbortController().signal };
  for await (const chunk of new ExtractiveChat().stream(req as unknown as ChatRequest)) if (chunk.type === "sources") cited = chunk.sources;
  return cited;
}

/** Runs a case through the passage selection and the quote-only answer, and judges it. */
export async function runCase(c: FollowUpCase): Promise<Outcome> {
  const query = c.rewrite === undefined ? c.question : c.rewrite === "echo" ? echoed(c.question) : c.rewrite;
  const listOf = (l: FollowUpCase["also"], q: string) => (typeof l === "function" ? l(q) : l);
  // What the searches can find, by name (the search with the whole conversation): a model can only lack one of those.
  const whole = [...c.history, c.question].join(" ");
  const found = new Set([...c.own, ...(c.prev ?? []), ...listOf(c.also, whole)].map((x) => nameOf(x).replace(/^V:/, "")));
  const find = async () => numbered(c.own);
  const findWords = async (q: string) => {
    const isAlso = q.endsWith(c.question);
    if (c.fail === (isAlso ? "also" : "prev")) throw new Error("search failed");
    return numbered(isAlso ? listOf(c.also, q) : (c.prev ?? listOf(c.also, q)));
  };
  // As a quote-only answer selects them (no language model answers), and as a model is given them.
  const select = (forModel: boolean) => {
    const p = { query, question: c.question, history: historyOf(c), log: { warn: () => undefined }, forModel };
    return turnPassages(find, findWords, p);
  };
  const quotes = await select(false);
  const turn = await select(true);
  const quotesQuery = quotesQueryOf(quotes, query, c.question);
  const [q25, q0] = [await quoted(c, quotes.sources, quotesQuery, 0.25), await quoted(c, quotes.sources, quotesQuery, 0)];

  const own = new Set(c.own.map((x) => x.chunkId));
  const bad = (x: SourcePassage) => serviceOf(x) !== c.service || (c.never ?? []).includes(nameOf(x).replace(/^V:/, ""));
  // A passage given to a model as context only (the earlier service's page for a narrowing follow-up): never quoted.
  const isContext = (x: SourcePassage) => !!(x as { context?: boolean }).context;
  const shown = (x: SourcePassage) => `${isContext(x) ? "ctx:" : ""}${nameOf(x)}`;
  const names = (l: SourcePassage[]) => l.map(nameOf).join(", ");
  /** Where a passage a model is given comes from: the follow-up's own search, or the earlier topic (as context or a source). */
  const origin = (x: SourcePassage) => (own.has(x.chunkId) ? "own search" : isContext(x) ? "earlier topic, context" : "earlier topic");
  const wantDocs = c.want.filter((w) => w !== "nothing");
  const wanted = (x: SourcePassage) => wantDocs.includes(nameOf(x).replace(/^V:/, ""));
  const wrong: string[] = [];
  const miss: string[] = [];

  const q25bad = q25.filter(bad);
  if (q25bad.length) wrong.push(`quotes ${names(q25bad)} at 0.25`);
  const q0bad = q0.filter(bad);
  if (q0bad.length) wrong.push(`quotes ${names(q0bad)} at floor 0`);
  const modelBad = turn.sources.filter(bad);
  if (modelBad.length) wrong.push(`model gets ${modelBad.map((x) => `${shown(x)} (${origin(x)})`).join(", ")}`);

  const quotesRight = q25.some(wanted) || (c.want.includes("nothing") && !q25.length);
  if (!quotesRight) miss.push(`quotes ${q25.length ? names(q25) : "nothing"} at 0.25`);
  const findable = wantDocs.filter((w) => found.has(w));
  if (findable.length && !turn.sources.some(wanted)) miss.push(`model lacks ${findable.join("/")}`);

  const verdict: Verdict = wrong.length ? "wrong" : miss.length ? "miss" : "right";
  return { verdict, why: wrong.length ? wrong : miss, model: turn.sources.map(shown), q25: q25.map(nameOf), q0: q0.map(nameOf) };
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * The cases the version before this change (release/1.0.55 at 8a00505c) answered right on this corpus, measured with
 * the same runCase: each must stay right.
 */
export const RIGHT_BEFORE: ReadonlySet<string> = new Set([
  "canteen-cost-faq.it.off", "canteen-cost-faq.it.rw", "canteen-cost-faq.en.off", "canteen-cost-faq.en.rw",
  "canteen-cost-faq.de.off", "canteen-cost-faq.de.rw", "canteen-cost-faq.es.off", "canteen-cost-faq.es.rw",
  "canteen-cost-faq.fr.off", "canteen-cost-faq.fr.rw", "canteen-hours-page.it.off", "canteen-hours-page.it.rw",
  "canteen-hours-page.en.off", "canteen-hours-page.en.rw", "canteen-hours-page.de.off", "canteen-hours-page.de.rw",
  "canteen-hours-page.es.off", "canteen-hours-page.es.rw", "canteen-hours-page.fr.off", "canteen-hours-page.fr.rw",
  "canteen-online-page.it.off", "canteen-online-page.en.off", "canteen-online-page.de.off",
  "canteen-online-page.es.off", "canteen-online-page.fr.off", "canteen-price-page.it.off",
  "canteen-price-page.it.rw", "canteen-price-page.en.off", "canteen-price-page.en.rw", "canteen-price-page.de.off",
  "canteen-price-page.de.rw", "canteen-price-page.es.off", "canteen-price-page.es.rw", "canteen-price-page.fr.off",
  "canteen-price-page.fr.rw", "registry-monday.it.off", "registry-monday.it.rw", "registry-monday.en.off",
  "registry-monday.en.rw", "registry-monday.de.off", "registry-monday.de.rw", "registry-monday.es.off",
  "registry-monday.es.rw", "registry-monday.fr.off", "registry-monday.fr.rw", "registry-then-tari.it.rw",
  "registry-then-tari.en.rw", "registry-then-tari.de.rw", "registry-then-tari.es.rw", "registry-then-tari.fr.rw",
  "tari-pensioners-named.it.off", "tari-pensioners-named.it.rw", "tari-pensioners-named.en.off",
  "tari-pensioners-named.en.rw", "tari-pensioners-named.de.off", "tari-pensioners-named.de.rw",
  "tari-pensioners-named.es.off", "tari-pensioners-named.es.rw", "tari-pensioners-named.fr.off",
  "tari-pensioners-named.fr.rw", "rewrite-keeps-short-faq-1.it.rw", "rewrite-keeps-short-faq-2.it.rw",
  "rewrite-keeps-short-faq-3.it.rw", "rewrite-keeps-short-faq-1.en.rw", "rewrite-keeps-short-faq-2.en.rw",
  "rewrite-keeps-short-faq-3.en.rw", "rewrite-keeps-short-faq-1.de.rw", "rewrite-keeps-short-faq-2.de.rw",
  "rewrite-keeps-short-faq-1.es.rw", "rewrite-keeps-short-faq-2.es.rw", "rewrite-keeps-short-faq-3.es.rw",
  "rewrite-keeps-short-faq-1.fr.rw", "rewrite-keeps-short-faq-2.fr.rw", "rewrite-keeps-short-faq-3.fr.rw",
  "rewrite-keeps-faq.it.rw", "rewrite-keeps-faq.en.rw", "rewrite-keeps-faq.de.rw", "rewrite-keeps-faq.es.rw",
  "rewrite-keeps-faq.fr.rw", "rewrite-pay-keeps-cost-faq.it.rw", "rewrite-pay-keeps-cost-faq.en.rw",
  "rewrite-pay-keeps-cost-faq.de.rw", "rewrite-pay-keeps-cost-faq.es.rw", "rewrite-pay-keeps-cost-faq.fr.rw",
  "for-passport-page.it.rw", "for-passport-page.en.rw", "for-passport-page.de.rw", "for-passport-page.es.rw",
  "for-passport-page.fr.rw", "for-carbonara-none.it.rw", "for-carbonara-none.en.rw", "for-carbonara-none.de.rw",
  "for-carbonara-none.es.rw", "for-carbonara-none.fr.rw", "for-pensioners-nothing-own.it.off",
  "for-pensioners-nothing-own.en.off", "for-pensioners-nothing-own.de.off", "for-pensioners-nothing-own.es.off",
  "for-pensioners-nothing-own.fr.off", "plain-pensioners-1.it.off", "plain-pensioners-2.it.off",
  "plain-pensioners-3.it.off", "plain-pensioners-1.en.off", "plain-pensioners-2.en.off", "plain-pensioners-3.en.off",
  "plain-pensioners-1.de.off", "plain-pensioners-2.de.off", "plain-pensioners-3.de.off", "plain-pensioners-1.es.off",
  "plain-pensioners-2.es.off", "plain-pensioners-3.es.off", "plain-pensioners-1.fr.off", "plain-pensioners-2.fr.off",
  "plain-pensioners-3.fr.off", "for-foreigners-bus-page.it.rw", "for-foreigners-bus-page.en.rw",
  "for-foreigners-bus-page.de.rw", "for-foreigners-bus-page.es.rw", "for-foreigners-bus-page.fr.rw",
  "pay-vs-cost-faq.it.off", "pay-vs-cost-faq.en.off", "pay-vs-cost-faq.de.off", "pay-vs-cost-faq.es.off",
  "pay-vs-cost-faq.fr.off", "where-place-faq.it.off", "where-place-faq.en.off", "where-place-faq.de.off",
  "where-place-faq.es.off", "where-place-faq.fr.off", "where-short-place-faq.it.off", "where-short-place-faq.en.off",
  "where-short-place-faq.de.off", "where-short-place-faq.es.off", "where-short-place-faq.fr.off", "short-faq.it.off",
  "short-faq.en.off", "short-faq.de.off", "short-faq.es.off", "short-faq.fr.off", "plural-prices-faq.it.off",
  "plural-prices-faq.en.off", "plural-prices-faq.de.off", "plural-prices-faq.es.off", "plural-prices-faq.fr.off",
  "accent-identita.it.off", "held-parking-appointment.it.off", "held-parking-appointment.en.off",
  "held-parking-appointment.de.off", "held-parking-appointment.es.off", "held-parking-appointment.fr.off",
  "held-disabled-for.it.off", "held-disabled-for.en.off", "held-disabled-for.de.off", "held-disabled-for.es.off",
  "held-disabled-for.fr.off", "held-for-driveway-page.it.rw", "held-for-driveway-page.en.rw",
  "held-for-driveway-page.de.rw", "held-for-driveway-page.es.rw", "held-for-driveway-page.fr.rw",
  "held-rewrite-nursery-faq.it.rw", "held-rewrite-nursery-faq.en.rw", "held-rewrite-nursery-faq.de.rw",
  "held-rewrite-nursery-faq.es.rw", "held-rewrite-nursery-faq.fr.rw", "third-bulky-items.it.off",
  "third-bulky-items.en.off", "third-bulky-items.de.off", "third-bulky-items.es.off", "third-bulky-items.fr.off",
  "third-wedding-advance.it.rw", "third-wedding-advance.en.rw", "third-wedding-advance.de.rw",
  "third-wedding-advance.es.rw", "third-wedding-advance.fr.rw", "third-wedding-room.it.off",
  "third-wedding-room.en.off", "third-wedding-room.de.off", "third-wedding-room.es.off", "third-wedding-room.fr.off",
  "third-switch-glass-page.it.rw", "third-switch-glass-page.en.rw", "third-switch-glass-page.de.rw",
  "third-switch-glass-page.es.rw", "third-switch-glass-page.fr.rw",
]);

describe("follow-up corpus (unit)", () => {
  it("has cases in every language", () => {
    for (const lang of LANGS) expect(CORPUS.filter((c) => c.lang === lang).length, lang).toBeGreaterThan(40);
    expect(new Set(CORPUS.map((c) => c.id)).size).toBe(CORPUS.length);
  });
  for (const c of CORPUS) {
    it(`${c.id} (${c.from}): ${c.history.join(" → ")} → ${c.question}${c.rewrite ? ` ⇒ ${c.rewrite}` : ""}`, async () => {
      const o = await runCase(c);
      expect(o.verdict === "wrong" ? o.why : [], "never another service").toEqual([]);
      if (RIGHT_BEFORE.has(c.id)) expect(o.verdict === "right" ? [] : o.why, "right before, right now").toEqual([]);
    });
  }
});
