/**
 * The words that tell how a visitor speaks of a subject, for the group a request goes to (1.0.56, teamFit.ts): one table, by
 * language, for every language the server has texts for (and Russian, which many who read Ukrainian write). They only ever
 * turn a clear answer into a question, or name the office itself: no word here sends a request anywhere.
 *
 * Phrases, one per comma, in lower case; accents are left out when they are read, and an apostrophe ends a word («c'entra» is
 * «c entra», "don't" is "don t"). A word that means something harmless in another of these languages stands in `own`: it counts
 * only in a text clearly written in its own language («ne» is «not» in Slovene and «of it» in Italian).
 */
import { stripAccents } from "../knowledge/tokenize.js";

interface Row {
  /** What denies: «non», "not", «niente», «nessuno». */
  deny: string;
  /** After (German and French: also before) a denial, what only says that something does not work or did not come: «non funziona», «non ho ricevuto» are about their subject. */
  trouble?: string;
  /** What names something else, or leaves a subject aside: «un altro ufficio», «a parte», "forget", "instead of". */
  other: string;
  /** What looks back at a subject that is over: «già», «grazie per», «ho parlato con». */
  over: string;
  /** The same, unless denied: «ho capito», never «non ho capito». */
  settled?: string;
  /** What makes the next words a place or a time, not the subject: «davanti alla scuola», «dopo la TAC». */
  beside: string;
  /** Fixed phrases whose words do not carry their subject: "in order to". */
  fixed?: string;
  /** Asking to be put through, before (German: after) the office's name: «parlare con», «passatemi». */
  talk?: string;
  /** What carries no subject and is in no stop list: words of a request for a person («subito», "urgently") and short replies («va bene», "alles klar"). */
  empty: string;
  /** Words of the lists above that count only in a text clearly in this language. */
  own?: string;
}

const LANGUAGES: Readonly<Record<string, Row>> = {
  it: {
    deny: "non, no, niente, nulla, nessun, nessuno, nessuna, neanche, nemmeno, neppure, mica",
    trouble:
      "funziona, funzionano, funzionava, riesco, riusciamo, riesce, riuscito, riuscita, capisco, capiamo, capito, chiaro, chiara, ricevuto, ricevuta, ricevo, arriva, arrivano, " +
      "arrivato, arrivata, arrivati, arrivate, trovo, trovato, trovata, posso, possiamo, pagato, pagata, aiuta, aiutato, risposto, so come, so quando, so quanto, so dove, so cosa, so quale, so quali",
    other:
      "altro, altra, altri, altre, altrove, altrimenti, diverso, diversa, a parte, tranne, eccetto, salvo, escluso, esclusa, fuorche, invece di, invece del, invece dello, invece della, invece dell, " +
      "invece dei, invece che, al posto, oltre a, oltre al, oltre alla, oltre all, oltre allo, oltre ai, oltre alle, lascia stare, lasci stare, lasciamo stare, lasciate stare, lascia perdere, lasci perdere, lasciamo perdere, " +
      "dimentica, dimentichi, dimenticate, dimentichiamo",
    over:
      "gia, risolto, risolta, grazie per, grazie del, grazie dello, grazie della, grazie dell, grazie dei, grazie delle, parlato con, parlato col, parlato coi, sentito, stato a, stato al, stato alla, stato all, " +
      "stata a, stata al, stata alla, stata all, andato a, andato al, andato alla, andato all, andata a, andata al, andata alla, andata all, prima ho, prima avevo, prima chiedevo, prima parlavo",
    settled: "capito, chiaro, chiarito, tutto a posto, tutto ok",
    beside: "davanti, vicino, vicina, vicini, vicine, accanto, di fronte, a fianco, di fianco, dietro, presso, fuori, nei pressi, intorno, attorno, lungo, dopo, durante, prima di, prima del, prima della, prima dell, sotto, sopra",
    fixed: "in visita, per conto",
    talk: "parlare, passarmi, passami, passatemi, mi passa, mi passi, mi passate, contattare, scrivere",
    empty:
      "aiuto, aiutarmi, aiutare, aiutami, aiutatemi, aiutate, passate, passatemi, passi, passa, rivolgo, rivolgermi, rivolgere, chiedo, dico, risponde, rispondere, risponda, rispondermi, rispondi, subito, urgente, " +
      "urgentemente, responsabile, tecnico, contattare, contattarmi, sentire, dipendente, vero, vera, reale, collega, assistente, chat, bot, robot, " +
      "bene, va bene, benissimo, perfetto, perfetta, ottimo, certo, certamente, d accordo, grazie mille, mille grazie, molte grazie, esatto, esattamente, giusto, capito, chiaro, pronto",
  },
  en: {
    deny:
      "not, no, never, nothing, none, nobody, neither, nor, don t, doesn t, didn t, isn t, wasn t, aren t, weren t, won t, wouldn t, haven t, hasn t, hadn t, dont, doesnt, didnt, isnt, wasnt, arent, wont, wouldnt, havent, hasnt, " +
      "can t, cant, cannot, couldn t, couldnt",
    trouble:
      "can t, cant, cannot, couldn t, couldnt, work, works, working, worked, receive, received, arrive, arrived, arriving, get, got, gotten, come, came, find, found, understand, load, loads, loading, open, opens, opening, clear, pay, paid, " +
      "show, shows, showing, see, help, helped, answer, answered, know how, know when, know where, know what, know which",
    other:
      "other, others, another, else, different, elsewhere, apart from, aside from, except, besides, instead of, rather than, forget, never mind, nevermind, ignore, leave aside, unrelated, nothing to do",
    over: "already, previously, thanks for, thank you for, resolved, solved, sorted, spoke to, spoke with, spoken to, spoken with, talked to, talked with, been to",
    settled: "understood, all clear, all good, got it, makes sense",
    beside: "in front of, near, nearby, next to, beside, behind, opposite, outside, across from, close to, around, after, during, before, along",
    fixed: "in order to, in order for, in order that, out of order, in return",
    talk: "speak, talk, transfer, connect, contact, reach, write, put me through",
    empty: "help, anyone, urgent, urgently, asap, contact, reach, manager, supervisor, transfer, connect, through, immediately, pls, plz, wanna, gimme, else, chat, bot, great, perfect, alright, all right, sure, good, very good, nice, understand, a lot, very much, of course",
  },
  es: {
    deny: "no, nada, nunca, ningun, ninguno, ninguna, tampoco",
    trouble:
      "funciona, funcionan, puedo, podemos, puede, entiendo, entendido, recibido, recibi, recibo, llega, llegan, llegado, encuentro, encontrado, consigo, pagado, claro, ayuda, ayudado, respondido, se como, se cuando, se cuanto, se donde, se que",
    other:
      "otro, otra, otros, otras, distinto, distinta, diferente, aparte, excepto, salvo, en vez de, en vez del, en lugar de, en lugar del, ademas de, ademas del, olvida, olvide, olvidad, olvidate, deja, dejemos",
    over: "ya, resuelto, resuelta, solucionado, gracias por, he hablado con, hable con, ya hable",
    settled: "entendido, claro, aclarado",
    beside: "delante, frente a, frente al, enfrente, cerca, junto a, junto al, al lado, detras, fuera, despues, durante, antes de, antes del, alrededor",
    talk: "hablar, paseme, pasame, paseenme, contactar, comunicarme, escribir",
    empty: "ayuda, ayudarme, ayudar, urgente, urgentemente, responsable, encargado, paseme, pasame, contactar, inmediatamente, muchas gracias, mil gracias, vale, bien, muy bien, perfecto, de acuerdo, genial, entiendo, claro",
    own: "ya",
  },
  fr: {
    deny: "pas, jamais, rien, aucun, aucune, nullement, non",
    trouble:
      "recu, recue, recus, fonctionne, fonctionnent, marche, marchent, peux, pouvons, arrive, arrivent, arrivee, comprends, compris, trouve, trouvee, paye, payee, clair, claire, aide, repondu, sais comment, sais quand, sais ou, sais combien",
    other:
      "autre, autres, sauf, hormis, excepte, a part, au lieu de, au lieu du, a la place, plutot que, oubliez, oublie, laissez tomber, laisse tomber, different, differente, ailleurs, en dehors de",
    over: "deja, resolu, resolue, merci pour, merci de la, merci du, parle avec",
    settled: "compris, clair",
    beside: "devant, pres, a cote, derriere, en face, dehors, apres, durant, pendant, avant, autour, le long, proche",
    talk: "parler, joindre, contacter, passez, transferez, ecrire",
    empty: "aide, aider, aidez, urgent, responsable, joindre, contacter, passez, transferez, immediatement, merci beaucoup, d accord, bien, tres bien, parfait, super, comprends",
  },
  de: {
    deny: "nicht, kein, keine, keinen, keinem, keiner, keines, nichts, nie, niemals, niemand, weder, nein",
    trouble:
      "funktioniert, funktionieren, kann, konnen, konnte, erhalten, bekommen, angekommen, gekommen, kommt, verstehe, verstanden, finde, gefunden, bezahlt, bezahlen, klar, geholfen, geantwortet, weiss wie, weiss wann, weiss wo, weiss was",
    other:
      "andere, anderen, anderer, anderes, anderem, anders, ausser, abgesehen, statt, anstatt, anstelle, vergessen sie, vergiss, lassen wir, sondern, sonstiges",
    over: "schon, bereits, erledigt, gelost, danke fur, vielen dank fur, gesprochen",
    settled: "verstanden, klar",
    beside: "vor, neben, hinter, gegenuber, in der nahe, nahe, nach, wahrend, ausserhalb, entlang",
    talk: "sprechen, verbinden, kontaktieren, reden, schreiben, erreichen",
    empty: "hilfe, helfen, jemand, dringend, sofort, kontaktieren, kontakt, verantwortlichen, zustandigen, weiterleiten, vielen dank, gut, sehr gut, alles klar, in ordnung, super, genau, perfekt, prima, verstehe",
  },
  pt: {
    deny: "nao, nunca, nada, nenhum, nenhuma, nem, tampouco",
    trouble:
      "funciona, funcionam, consigo, conseguimos, entendo, entendi, percebo, percebi, recebi, recebido, chegou, chega, encontro, encontrei, posso, podemos, paguei, claro, ajuda, ajudou, respondeu, sei como, sei quando, sei onde, sei quanto, sei o que",
    other:
      "outro, outra, outros, outras, diferente, alem de, alem do, alem da, exceto, salvo, a parte, em vez de, em vez do, em vez da, ao inves, esqueca, esquece, tirando",
    over: "ja, resolvido, resolvida, obrigado pela, obrigado pelo, obrigada pela, obrigada pelo, falei com",
    settled: "entendi, percebi, claro",
    beside: "em frente, perto, ao lado, atras, fora, depois, durante, antes de, antes do, antes da, junto a, junto ao",
    talk: "falar, conversar, passe, contactar, contatar, escrever",
    empty: "ajuda, ajudar, urgente, responsavel, contactar, contatar, imediatamente, muito obrigado, muito obrigada, tudo bem, esta bem, muito bem, perfeito, otimo, certo, entendo",
    own: "ja",
  },
  ro: {
    deny: "nu, nici, nimic, niciun, nicio, niciodata",
    other: "alt, alta, altul, altele, altceva, altcineva, alte, alti, in afara, in loc de, lasati, uitati",
    over: "deja, rezolvat, rezolvata, multumesc pentru, vorbit cu",
    beside: "in fata, langa, aproape, in spatele, dupa, inainte de",
    talk: "vorbi, vorbesc, contacta, contactez",
    empty: "ajutor, ajuta, urgent, imediat, multumesc, mersi, bine, foarte bine, buna, buna ziua, perfect, desigur",
    own: "alt, alta, alte",
  },
  sq: {
    deny: "nuk, jo, mos, s, asgje, asnje, askush, kurre",
    other: "tjeter, tjera, pervec, ne vend te, harroje, harrojeni",
    over: "tashme, zgjidhur, faleminderit per",
    beside: "perballe, perpara, afer, prane, mbrapa",
    talk: "flas, kontaktoj, kontaktoje",
    empty: "ndihme, urgjent, menjehere, faleminderit, shume, mire, dakord, pershendetje",
    own: "jo, mos, s",
  },
  sl: {
    deny: "ne, ni, nisem, nisva, nismo, nocem, nimam, nima, nic, nikoli, noben, nobena",
    other: "drug, drugo, drugi, druga, druge, drugega, drugem, drugje, razen, namesto, pozabite",
    over: "ze, reseno, hvala za, govoril z, govorila z",
    beside: "pred, blizu, poleg, zraven, nasproti, med",
    talk: "govoriti, govoril, govorila, kontaktirati",
    empty: "pomoc, nujno, takoj, hvala, najlepsa, lepa, dobro, v redu, dober dan, zdravo",
    own: "ne, ni, ze, drug, druge, med",
  },
  uk: {
    deny: "не, ні, ніколи, нічого, жоден, жодна, жодне, немає",
    other: "інше, інший, інша, інші, іншого, іншої, іншу, іншому, крім, окрім, замість, забудьте",
    over: "вже, уже, вирішено, дякую за",
    beside: "перед, біля, поруч, поряд, навпроти, після, поблизу",
    talk: "поговорити, говорити, зв'язатися, з'єднайте",
    empty: "допомога, допоможіть, терміново, дякую, добре, добрий день, вітаю, гаразд, зрозуміло",
  },
  ru: {
    deny: "не, нет, никогда, ничего, никакой, никакая",
    other: "другой, другая, другое, другие, другого, другую, другом, иначе, кроме, вместо, забудьте",
    over: "уже, решено, спасибо за",
    beside: "перед, возле, около, рядом, напротив, после, вблизи",
    talk: "поговорить, говорить, связаться, соедините",
    empty: "помощь, помогите, срочно, спасибо, хорошо, здравствуйте, добрый день, ладно, понятно",
  },
  ar: {
    deny: "لا, ليس, ليست, لست, وليس, غير, لم, لن",
    other: "آخر, أخرى, باستثناء, بدلا, ماعدا, انس",
    over: "سبق, بالفعل, شكرا على",
    beside: "أمام, قرب, بجانب, خلف, بعد, مقابل",
    talk: "التحدث, التواصل, أتحدث, أتواصل",
    empty: "مساعدة, عاجل, فورا, شكرا, حسنا, مرحبا, تمام",
  },
};

/** Chinese and Japanese write no spaces: any of these in a text makes it a question. */
const NO_SPACES: Readonly<Record<string, RegExp>> = {
  zh: /不是|不想|不要|不用|不需要|无关|無關|别的|別的|其他|其它|另外|另一|除了|而不|已经|已經|忘了|算了|解决了|解決了|谢谢你关于|附近|旁边|旁邊|对面|對面|门口|門口|前面/u,
  ja: /ではな|じゃな|でなく|別の|他の|ほかの|以外|もう|すでに|既に|いらな|不要|忘れて|の前|の近く|の隣/u,
};

type Kind = "deny" | "trouble" | "other" | "over" | "settled" | "beside" | "fixed" | "talk" | "empty";
interface Phrase {
  words: string[];
  /** The languages it counts in; null: in a text of any language. */
  only: Set<string> | null;
}

/** Each kind's phrases by their first word. */
const TABLE = new Map<Kind, Map<string, Phrase[]>>();
for (const [language, row] of Object.entries(LANGUAGES)) {
  const own = new Set((row.own ?? "").split(",").map((p) => p.trim()));
  for (const [kind, list] of Object.entries(row) as [Kind | "own", string][]) {
    if (kind === "own") continue;
    const phrases = TABLE.get(kind) ?? new Map<string, Phrase[]>();
    TABLE.set(kind, phrases);
    for (const text of list.split(",").map((p) => p.trim()).filter(Boolean)) {
      const words = stripAccents(text).split(/[\s']+/);
      const same = phrases.get(words[0]!)?.find((p) => p.words.join(" ") === words.join(" "));
      if (same) {
        if (!own.has(text)) same.only = null;
        else same.only?.add(language);
      } else phrases.set(words[0]!, [...(phrases.get(words[0]!) ?? []), { words, only: own.has(text) ? new Set([language]) : null }]);
    }
  }
}

/** Whether a language's denials are known: in another one nobody can tell what a visitor denies, so they are asked. */
export const knowsLanguage = (language: string): boolean => Object.hasOwn(LANGUAGES, language) || Object.hasOwn(NO_SPACES, language);

/** Portuguese writes «in the» as «no» («no cartão»): there it denies nothing. */
const NOT_A_DENIAL: Readonly<Record<string, string>> = { no: "pt" };

/** How many words from `at` a phrase of this kind takes; 0: none starts there. `language`: the text's own, when it is clear. */
export function phraseAt(kind: Kind, words: readonly string[], at: number, language: string | null): number {
  let most = 0;
  for (const p of TABLE.get(kind)?.get(words[at]!) ?? []) {
    if (p.words.length <= most || (p.only && !(language && p.only.has(language)))) continue;
    if (language && NOT_A_DENIAL[p.words[0]!] === language && p.words.length === 1) continue;
    if (p.words.every((w, i) => words[at + i] === w)) most = p.words.length;
  }
  return most;
}

/** Whether a text without spaces between its words denies, leaves aside or looks back (NO_SPACES). */
export const doubtfulWithoutSpaces = (text: string): boolean => Object.values(NO_SPACES).some((r) => r.test(text));
