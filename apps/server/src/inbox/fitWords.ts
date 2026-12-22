/**
 * The words that tell how a visitor speaks of a subject, for the group a request goes to (1.0.56, teamFit.ts): one table, by
 * language, for every language the server has texts for (and Russian, which many who read Ukrainian write). They only ever
 * turn a clear answer into a question, or name the office itself: no word here sends a request anywhere.
 *
 * Phrases, one per comma, in lower case; accents are left out when they are read, and an apostrophe ends a word («c'entra» is
 * «c entra», "don't" is "don t"). A word that means something harmless in another of these languages stands in `own`: it counts
 * only in a text clearly written in its own language («ne» is «not» in Slovene and «of it» in Italian); a denial also in a
 * text whose language is not clear, since a question costs less than the office a visitor rules out.
 */
import { stripAccents } from "../knowledge/tokenize.js";

interface Row {
  /** What denies: «non», "not", «niente», «nessuno», also as chats write it: «nn», "dnt", «nich», «c pa». Not «without»: «sono senza carta d'identità» is about it. */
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
    deny:
      "non, no, niente, nulla, nessun, nessuno, nessuna, neanche, nemmeno, neppure, mica, macche, manco, nnt, nient, nente, nun, nesun, nesuno, nesuna, neanke, nemeno, " +
      "n e, n era, n riguarda, n c entra, n centra, n si, n mi, n ho, n voglio, n vorrei, n devo, n parlo, n chiedo, n sono, n serve, n per, n x",
    trouble:
      "funziona, funzionano, funzionava, riesco, riusciamo, riesce, riuscito, riuscita, capisco, capiamo, capito, chiaro, chiara, ricevuto, ricevuta, ricevo, arriva, arrivano, " +
      "arrivato, arrivata, arrivati, arrivate, trovo, trovato, trovata, posso, possiamo, pagato, pagata, aiuta, aiutato, risposto, so come, so quando, so quanto, so dove, so cosa, so quale, so quali",
    other:
      "altro, altra, altri, altre, altrove, altrimenti, diverso, diversa, a parte, tranne, eccetto, salvo, escluso, esclusa, fuorche, invece di, invece del, invece dello, invece della, invece dell, " +
      "invece dei, invece che, al posto, oltre a, oltre al, oltre alla, oltre all, oltre allo, oltre ai, oltre alle, lascia stare, lasci stare, lasciamo stare, lasciate stare, lascia perdere, lasci perdere, lasciamo perdere, " +
      "dimentica, dimentichi, dimenticate, dimentichiamo, " +
      "apparte, oltre la, oltre il, oltre le, oltre i, oltre l, piuttosto che, piuttosto di, lasciala, lascialo, lasciamola, lasciamolo, lascia xdere, lascia star, dimenticati, dimentichiamoci, basta, stop, " +
      "lasciamo la, lasciamo il, lasciamo le, lasciamo i, mettiamo da parte, messo da parte, messa da parte, tolta la, tolto il, al di la, scordati, scordiamoci",
    over:
      "gia, risolto, risolta, grazie per, grazie del, grazie dello, grazie della, grazie dell, grazie dei, grazie delle, parlato con, parlato col, parlato coi, sentito, stato a, stato al, stato alla, stato all, " +
      "stata a, stata al, stata alla, stata all, andato a, andato al, andato alla, andato all, andata a, andata al, andata alla, andata all, prima ho, prima avevo, prima chiedevo, prima parlavo, " +
      "a posto, e ok, sistemato, sistemata, chiuso il discorso, discorso chiuso, capitolo chiuso, grazie x, grz per, grz x, parlato cn, parlato dei, parlato della, parlato di",
    settled: "capito, chiaro, chiarito, tutto a posto, tutto ok",
    beside: "davanti, vicino, vicina, vicini, vicine, accanto, di fronte, a fianco, di fianco, dietro, presso, fuori, nei pressi, intorno, attorno, lungo, dopo, durante, prima di, prima del, prima della, prima dell, sotto, sopra",
    fixed: "in visita, per conto",
    own: "nun, n si, n mi, n per, stop",
    talk: "parlare, passarmi, passami, passatemi, mi passa, mi passi, mi passate, contattare, scrivere",
    empty:
      "aiuto, aiutarmi, aiutare, aiutami, aiutatemi, aiutate, passate, passatemi, passi, passa, rivolgo, rivolgermi, rivolgere, chiedo, dico, risponde, rispondere, risponda, rispondermi, rispondi, subito, urgente, " +
      "urgentemente, responsabile, tecnico, contattare, contattarmi, sentire, dipendente, vero, vera, reale, collega, assistente, chat, bot, robot, " +
      "bene, va bene, benissimo, perfetto, perfetta, ottimo, certo, certamente, d accordo, grazie mille, mille grazie, molte grazie, esatto, esattamente, giusto, capito, chiaro, pronto",
  },
  en: {
    deny:
      "not, no, never, nothing, none, nobody, neither, nor, don t, doesn t, didn t, isn t, wasn t, aren t, weren t, won t, wouldn t, haven t, hasn t, hadn t, dont, doesnt, didnt, isnt, wasnt, arent, wont, wouldnt, havent, hasnt, " +
      "can t, cant, cannot, couldn t, couldnt, shouldn t, shouldnt, needn t, neednt, mustn t, mustnt, ain t, aint, dnt, dn t, nt, dosnt, dosent, doesent, havnt, werent, hadnt, nope, nop, nah, naw, neva, nothin, nuthin, noone",
    own: "dont, wont",
    trouble:
      "can t, cant, cannot, couldn t, couldnt, work, works, working, worked, receive, received, arrive, arrived, arriving, get, got, gotten, come, came, find, found, understand, load, loads, loading, open, opens, opening, clear, pay, paid, " +
      "show, shows, showing, see, help, helped, answer, answered, know how, know when, know where, know what, know which",
    other:
      "other, others, another, else, different, elsewhere, apart from, aside from, except, besides, instead of, rather than, forget, never mind, nevermind, ignore, leave aside, unrelated, nothing to do, to do with, can t be, cant be, cannot be, couldn t be, couldnt be, " +
      "4get, nvm, skip, enough about, enough of, enough with, stop with, stop the, stop about, stop asking, stop talking, anything but, everything but, leave it, leave that, leave the, " +
      "aside, drop the, drop it, moving on, move on",
    over:
      "already, previously, thanks for, thank you for, resolved, solved, sorted, spoke to, spoke with, spoken to, spoken with, talked to, talked with, been to, " +
      "alrdy, alredy, allready, is done, is fine, is ok, is okay, is good, is over, is sorted, done with, thx for, thnx for, tnx for, ty for, thanks 4, spoke about, spoken about, talked about, asked about, " +
      "all done, got my answer, cheers for",
    settled: "understood, all clear, all good, got it, makes sense",
    beside: "in front of, near, nearby, next to, beside, behind, opposite, outside, across from, close to, around, after, during, before, along",
    fixed: "in order to, in order for, in order that, out of order, in return",
    talk: "speak, talk, transfer, connect, contact, reach, write, put me through",
    empty: "help, anyone, urgent, urgently, asap, contact, reach, manager, supervisor, transfer, connect, through, immediately, pls, plz, wanna, gimme, else, chat, bot, great, perfect, alright, all right, sure, good, very good, nice, understand, a lot, very much, of course",
  },
  es: {
    deny: "no, nada, nda, nunca, nunk, jamas, nadie, ni, ningun, ninguno, ninguna, ningunos, ningunas, tampoco, tampco, tpc, tmpc, nop, nope, nel",
    trouble:
      "funciona, funcionan, puedo, podemos, puede, entiendo, entendido, recibido, recibi, recibo, llega, llegan, llegado, encuentro, encontrado, consigo, pagado, claro, ayuda, ayudado, respondido, se como, se cuando, se cuanto, se donde, se que",
    other:
      "otro, otra, otros, otras, distinto, distinta, diferente, aparte, excepto, salvo, en vez de, en vez del, en lugar de, en lugar del, ademas de, ademas del, olvida, olvide, olvidad, olvidate, deja, dejemos, " +
      "basta, dejate, dejad, dejemonos, menos el, menos la, menos los, menos las, quitando, " +
      "dejando",
    over: "ya, resuelto, resuelta, solucionado, gracias por, he hablado con, hable con, ya hable, arreglado, arreglada, gracias x, grax por",
    settled: "entendido, claro, aclarado",
    beside: "delante, frente a, frente al, enfrente, cerca, junto a, junto al, al lado, detras, fuera, despues, durante, antes de, antes del, alrededor",
    talk: "hablar, paseme, pasame, paseenme, contactar, comunicarme, escribir",
    empty: "ayuda, ayudarme, ayudar, urgente, urgentemente, responsable, encargado, paseme, pasame, contactar, inmediatamente, muchas gracias, mil gracias, vale, bien, muy bien, perfecto, de acuerdo, genial, entiendo, claro",
    own: "ya, ni, nel",
  },
  fr: {
    deny:
      "pas, jamais, jms, rien, ri1, aucun, aucune, aucuns, aucunes, auc, nullement, nul, nulle, guere, personne ne, non, nan, ni, cpas, jpas, spas, " +
      "c pa, est pa, cest pa, concerne pa, veux pa, veu pa, parle pa, suis pa, ai pa, pa pour, pa la, pa le, pa les, pa de, pa du, pa sur",
    own: "nan, ni, nul, nulle, auc, pa la, pa le, pa de, pa sur, stop, hors, termine",
    trouble:
      "recu, recue, recus, fonctionne, fonctionnent, marche, marchent, peux, pouvons, arrive, arrivent, arrivee, comprends, compris, trouve, trouvee, paye, payee, clair, claire, aide, repondu, sais comment, sais quand, sais ou, sais combien",
    other:
      "autre, autres, sauf, hormis, excepte, a part, au lieu de, au lieu du, a la place, plutot que, oubliez, oublie, laissez tomber, laisse tomber, different, differente, ailleurs, en dehors de, " +
      "laisse la, laisse le, laisse les, laissez la, laissez le, laissez les, laissons, stop, assez de, mis a part, hors",
    over:
      "deja, resolu, resolue, merci pour, merci de la, merci du, parle avec, est regle, est reglee, c regle, cest regle, c bon, c est bon, cest bon, dja, termine, terminee, mrc pour, " +
      "est fini, cest fini, c fini, merci pr",
    settled: "compris, clair",
    beside: "devant, pres, a cote, derriere, en face, dehors, apres, durant, pendant, avant, autour, le long, proche",
    talk: "parler, joindre, contacter, passez, transferez, ecrire",
    empty: "aide, aider, aidez, urgent, responsable, joindre, contacter, passez, transferez, immediatement, merci beaucoup, d accord, bien, tres bien, parfait, super, comprends",
  },
  de: {
    deny:
      "nicht, nich, nciht, nihct, nit, ned, net, nichts, nix, nuscht, nichmal, nie, niemals, nimmer, niemand, niemanden, niemandem, nirgends, weder, nein, nee, noe, " +
      "kein, keine, keinen, keinem, keiner, keines, keins, keinerlei, keineswegs, keinesfalls, keen, keene, keenen, koa, koan",
    own: "nit, ned, net, nee, noe, keen, koa",
    trouble:
      "funktioniert, funktionieren, kann, konnen, konnte, erhalten, bekommen, angekommen, gekommen, kommt, verstehe, verstanden, finde, gefunden, bezahlt, bezahlen, klar, geholfen, geantwortet, weiss wie, weiss wann, weiss wo, weiss was",
    other:
      "andere, anderen, anderer, anderes, anderem, anders, ausser, abgesehen, statt, anstatt, anstelle, vergessen sie, vergiss, lassen wir, sondern, sonstiges, " +
      "lass die, lass das, lass den, lasst, genug, schluss mit, stopp",
    over: "schon, bereits, erledigt, gelost, danke fur, vielen dank fur, gesprochen, fertig mit, danke fuer, geklart, geklaert",
    settled: "verstanden, klar",
    beside: "vor, neben, hinter, gegenuber, in der nahe, nahe, nach, wahrend, ausserhalb, entlang",
    talk: "sprechen, verbinden, kontaktieren, reden, schreiben, erreichen",
    empty: "hilfe, helfen, jemand, dringend, sofort, kontaktieren, kontakt, verantwortlichen, zustandigen, weiterleiten, vielen dank, gut, sehr gut, alles klar, in ordnung, super, genau, perfekt, prima, verstehe",
  },
  pt: {
    deny:
      "nao, naum, nunca, jamais, nada, nd, nda, ninguem, ngm, nenhum, nenhuma, nenhuns, nenhumas, nem, tampouco, nops, n, " +
      "n e, n era, n quero, n queria, n preciso, n tem, n tenho, n falei, n estou, n sobre",
    trouble:
      "funciona, funcionam, consigo, conseguimos, entendo, entendi, percebo, percebi, recebi, recebido, chegou, chega, encontro, encontrei, posso, podemos, paguei, claro, ajuda, ajudou, respondeu, sei como, sei quando, sei onde, sei quanto, sei o que",
    other:
      "outro, outra, outros, outras, diferente, alem de, alem do, alem da, exceto, salvo, a parte, em vez de, em vez do, em vez da, ao inves, esqueca, esquece, tirando, " +
      "basta, chega de, deixa a, deixa o, deixe a, deixe o, deixa la, menos a, menos o",
    over: "ja, resolvido, resolvida, obrigado pela, obrigado pelo, obrigada pela, obrigada pelo, falei com, obg pela, obg pelo, obrigado por, obrigada por",
    settled: "entendi, percebi, claro",
    beside: "em frente, perto, ao lado, atras, fora, depois, durante, antes de, antes do, antes da, junto a, junto ao",
    talk: "falar, conversar, passe, contactar, contatar, escrever",
    empty: "ajuda, ajudar, urgente, responsavel, contactar, contatar, imediatamente, muito obrigado, muito obrigada, tudo bem, esta bem, muito bem, perfeito, otimo, certo, entendo",
    own: "ja, n",
  },
  ro: {
    deny:
      "nu, nui, nici, nimic, nimica, nimeni, niciun, nicio, niciodata, nicidecum, deloc, n am, n ai, n are, n avem, n aveti, n au, n as, n ar, n a, n o, nam, nai, nare, nau",
    other: "alt, alta, altul, altele, altceva, altcineva, alte, alti, in afara, in loc de, lasati, uitati, alt ceva, decat, lasa, uita, gata",
    over: "deja, rezolvat, rezolvata, multumesc pentru, vorbit cu, mersi pentru",
    beside: "in fata, langa, aproape, in spatele, dupa, inainte de",
    talk: "vorbi, vorbesc, contacta, contactez",
    empty: "ajutor, ajuta, urgent, imediat, multumesc, mersi, bine, foarte bine, buna, buna ziua, perfect, desigur",
    own: "alt, alta, alte, n a, n o, nam, nai, nare, nau, uita, gata",
  },
  sq: {
    deny:
      "nuk, nk, jo, mos, s, as, asgje, asnje, asnjehere, askush, askend, askujt, aspak, kurre, kurrsesi, hic, ska, skam, skemi, skane, skisha, sdua, sdi, seshte, sjam, sjane, skerkoj",
    other: "tjeter, tjera, pervec, ne vend te, harroje, harrojeni, lere, lereni, boll, mjaft, pos",
    over: "tashme, zgjidhur, faleminderit per, mbaroi",
    beside: "perballe, perpara, afer, prane, mbrapa",
    talk: "flas, kontaktoj, kontaktoje",
    empty: "ndihme, urgjent, menjehere, faleminderit, shume, mire, dakord, pershendetje",
    own: "jo, mos, s, as, ska, pos",
  },
  sl: {
    deny:
      "ne, ni, nisem, nism, nisi, nisva, nismo, niste, niso, nocem, nocm, nimam, nimamo, nima, nic, nc, nikoli, nihce, nikogar, nikakor, nikakrsen, nikakrsna, niti, nebi, nebom, nej, " +
      "noben, nobena, nobenega, nobene, nobenih",
    other: "drug, drugo, drugi, druga, druge, drugega, drugem, drugje, razen, namesto, pozabite, pozabi, pozabimo, pusti, pustite, pustimo, dovolj",
    over: "ze, reseno, hvala za, sem govoril, sem govorila, govoril sem, govorila sem, urejeno, koncano",
    beside: "pred, blizu, poleg, zraven, nasproti, med",
    talk: "govoriti, govoril, govorila, kontaktirati",
    empty: "pomoc, nujno, takoj, hvala, najlepsa, lepa, dobro, v redu, dober dan, zdravo",
    own: "ne, ni, nc, nej, ze, drug, druge, med",
  },
  uk: {
    deny:
      "не, нє, ні, ніт, ніколи, нічого, нічо, ніхто, нікого, ніякий, ніяка, ніяке, ніякого, ніякої, ніяких, ніяк, жоден, жодна, жодне, жодні, жодного, жодної, жодних, немає, нема, неє, " +
      "нехочу, нетреба, непотрібно, непотрібен, непотрібна",
    other: "інше, інший, інша, інші, іншого, іншої, іншу, іншому, крім, окрім, замість, забудьте, забудь, забудьмо, облиш, облиште, залиш, залиште, досить, годі",
    over: "вже, уже, вирішено, дякую за, вирішив, вирішила, вирішили",
    beside: "перед, біля, поруч, поряд, навпроти, після, поблизу",
    talk: "поговорити, говорити, зв'язатися, з'єднайте",
    empty: "допомога, допоможіть, терміново, дякую, добре, добрий день, вітаю, гаразд, зрозуміло",
  },
  ru: {
    deny:
      "не, нет, нету, неа, ни, никогда, ничего, ниче, ничо, никто, никого, никакой, никакая, никакое, никакие, никакого, никаких, никак, нехочу, ненадо, ненужно, ненужен, ненужна",
    other: "другой, другая, другое, другие, другого, другую, другом, иначе, кроме, вместо, забудьте, забудь, забудем, оставь, оставьте, оставим, хватит, довольно",
    over: "уже, решено, спасибо за, решил, решила, решили, разобрались, разобрался, разобралась",
    beside: "перед, возле, около, рядом, напротив, после, вблизи",
    talk: "поговорить, говорить, связаться, соедините",
    empty: "помощь, помогите, срочно, спасибо, хорошо, здравствуйте, добрый день, ладно, понятно",
  },
  ar: {
    deny:
      "لا, ولا, ليس, ليست, لست, وليس, مش, مو, موش, مب, مهب, ماهب, غير, لم, لن, لاعلاقة, لااريد, لاأريد, " +
      "ما أبي, ما أبغى, ما ابغي, ما أريد, ما بدي, ما أحتاج, ما أقصد, ما أسأل, ما سألت, ما طلبت, ما قلت, ما كنت, ما عندي, ما لي, ما له, ما لها, ما يخص, ما تخص, ما يتعلق, ما تتعلق, ما يهمني, ما تهمني, " +
      "مابي, ماابي, ماابغى, مابغى, مابغي, مااريد, مابدي, ماعندي, ماعنديش, معنديش, مالي, ماله, مالها, مالوش, ملوش, مالهاش, ملهاش, مايخص, مايهمني, ماتهمني, ماني, ماكو, مافي, مافيش, مفيش",
    other: "آخر, أخرى, باستثناء, بدلا, ماعدا, انس, انسى, انسي, انسوا, اترك, اتركي, اتركوا, كفى, كفاية, خلاص, سيبك, دعنا",
    over: "سبق, بالفعل, شكرا على, انتهى, انتهت, انحلت",
    beside: "أمام, قرب, بجانب, خلف, بعد, مقابل",
    talk: "التحدث, التواصل, أتحدث, أتواصل",
    empty: "مساعدة, عاجل, فورا, شكرا, حسنا, مرحبا, تمام",
  },
  // «Not» and «no» of languages the server has no texts for, for a text too short to tell its language (a clear one is asked: knowsLanguage).
  others: { deny: "niet, geen, nie, nije, nisam, nem, nincs, inte, ikke, neni, degil, yok, tidak, bukan, khong", other: "", over: "", beside: "", empty: "" },
};

/**
 * Chinese and Japanese write no spaces: any of these in a text makes it a question. In Chinese every character that denies
 * counts, but for the words that only hold one (`harmless`: «非常») or say that something does not work («收不到»).
 */
const NO_SPACES: Readonly<Record<string, { doubt: RegExp; harmless?: RegExp }>> = {
  zh: {
    doubt: /[不没沒非无無别別甭勿唔冇]|(?<!\d)8[是要想]|莫[提说說]|其他|其它|另外|另一|除了|以外|已经|已經|已解|忘了|忘掉|算了|够了|夠了|解决了|解決了|搞定|清楚了|[说說]完|[换換][个個]?[话話][题題]|[办辦]好了|[处處]理好了|放一[边邊]|撇[开開]|谢谢你关于|附近|旁边|旁邊|对面|對面|门口|門口|前面/u,
    harmless:
      /不能|不了|不到|不会|不會|不知道|不懂|不明白|不清楚|不好意思|不见|不見|不动产|不動產|不燃|不可回收|[没沒](?:有)?(?:收到|到账|到賬|寄到|来|來)|[无無](?:法|障碍|障礙|线|線)|非(?:常|法|机动|機動|居民)|[特区區性级級分类類][别別](?!的)/gu,
  },
  ja: {
    doubt:
      /な[いく]|ませ[んぬ]|ねえ|ちゃ(?:う|いま)|違(?:う|い|って|くて)|ちが[うい]|無関係|別の|他の|ほかの|以外|もう|すでに|既に|済[みん]|終わ|解決(?:しま|済|した(?!い))|別件|[件は]ありがと|不要|結構です|いいから|やめて|おしまい|さておき|置いとい|置いておい|忘れて|の前|の近く|の隣/u,
    harmless:
      /すみません|つない|(?:ない|ません)(?:の|ん)?(?:でしょう|です)?か|(?:わから|分から|でき|出来|届か|届き|届いてい?|もらえ|受け取れ|受け取ってい?|来て?い?|動か|動き|使え|払え|払ってい?|知ら|知り|しれ|なら|なり|いけ)(?:ない|ません)|少ない|危ない|なく(?:し|な[っり])/gu,
  },
};
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;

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

/** «Nn», «nooo», «nuuu», however long. */
const LONG_NO = /^(?:n{2,}o*n*|n([aeiou])\1{2,}[hnt]*|noo)$/;

/** How many words from `at` a phrase of this kind takes; 0: none starts there. `language`: the text's own, when it is clear. */
export function phraseAt(kind: Kind, words: readonly string[], at: number, language: string | null): number {
  let most = kind === "deny" && LONG_NO.test(words[at]!) ? 1 : 0;
  for (const p of TABLE.get(kind)?.get(words[at]!) ?? []) {
    // One letter alone («s», «n») is too little to go by without its language.
    if (p.words.length <= most || (p.only && !(language ? p.only.has(language) : kind === "deny" && (p.words.length > 1 || p.words[0]!.length > 1)))) continue;
    if (language && NOT_A_DENIAL[p.words[0]!] === language && p.words.length === 1) continue;
    if (p.words.every((w, i) => words[at + i] === w)) most = p.words.length;
  }
  return most;
}

/** Whether a text without spaces between its words denies, leaves aside or looks back (NO_SPACES). */
export function doubtfulWithoutSpaces(text: string): boolean {
  const { doubt, harmless } = NO_SPACES[KANA.test(text) ? "ja" : "zh"]!;
  return doubt.test(harmless ? text.replace(harmless, "") : text);
}
