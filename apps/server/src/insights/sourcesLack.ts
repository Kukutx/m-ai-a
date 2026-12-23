import { sentenceEnds } from "../knowledge/excerpt.js";

/**
 * Whether an answer opens by saying that its sources lack what was asked («Le fonti non indicano come fare domanda; la
 * pagina [1] dice a chi è rivolto il servizio»), although it cites a page beside that. Only its first sentence is read,
 * after a title and a greeting or an apology: an answer that gives what was asked and adds that one detail is missing,
 * or whom to ask for other cases, is an answer. Read in the languages the server speaks; when in doubt it is false.
 *
 * An answer can be negative too («No appointment is needed», «The card does not show the address»), so for each language:
 * - the SOURCES an assistant speaks of («fonti», «sources») may lack anything; a PAGE or the site must not *say* it, or
 *   hold no INFORMATION on it: «the site does not provide paper forms» is an answer;
 * - «it is not specified», without the sources named, only at the end of its clause or before a question word, and not of
 *   something else that would show it («sulla tessera non è indicato»);
 * - the assistant does not have it, know it or find it, or cannot say whether, when, how (not «I can't tell you the password»).
 *
 * Patterns: `\b` and `\w` stand for letters of any alphabet, `~` for a few words in between in the same clause, `¤` for a
 * citation, `$` for the end of a clause.
 */
const compile = (patterns: string[]) =>
  new RegExp(
    patterns
      .join("|")
      .replaceAll("$", "(?= ?(?:¤|[.,;:!…–-]|$))")
      .replaceAll("~", "[^.!?;:。！？；：]{0,60}?")
      .replaceAll("\\b", "(?:(?<=\\p{L})(?!\\p{L})|(?<!\\p{L})(?=\\p{L}))")
      .replaceAll("\\w", "\\p{L}"),
    "u",
  );

const IT = {
  sources: "(?:(?:fonti|passaggi|brani|estratti)\\b|(?:fonte|passaggio|brano|estratto|documento)(?= ¤)|(?:document[oi]|test[oi]|informazioni|pagine|material[ei]|contenuti) (?:disponibil|consultat|fornit|(?:che ho )?a (?:mia )?disposizione|che ho|in mio possesso)\\w*)",
  page: "(?:(?:pagin[ae]|sito|documentazione|informazioni)\\b|sched[ae](?= ¤| (?:del|dedicat|informativ|consultat))|sezion[ei] (?:dedicat|del sito))",
  info: "(?:informazion|indicazion|dettagl|riferiment|notizi|cenn)",
  said: "(?:specificat|indicat|riportat|precisat|menzionat|descritt|spiegat|chiarit|citat|dettagliat)[oaei]",
  ask: "(?:se|che|cosa|come|com'è|quando|quant\\w+|dov\\w+|chi|qual\\w*|entro|a chi|da quando)\\b",
};
const EN = {
  sources: "(?:sources?|passages?|excerpts?|documents (?:i have|available|provided)|information (?:i have|available|provided)|available (?:information|pages?|documents?|materials?))",
  page: "(?:pages?|site|website|documentation|materials?)",
  info: "(?:information|details?|mention|indication|guidance)",
  said: "(?:stated|mentioned|specified|described|covered|indicated|explained|detailed|addressed|given|set out|spelled out)",
  ask: "(?:whether|if|when|what|which|where|who|how|that|why)\\b",
};
const DE = {
  sources: "(?:quellen?|textstellen|abschnitte?|(?:verfügbaren|vorliegenden) (?:unterlagen|informationen|texten?|seiten))",
  page: "(?:seiten?|website|webseite|internetseite|dokumentation|informationen)",
  info: "(?:information|angabe|hinweis|auskunft|einzelheit|aussage)",
  said: "(?:angegeben|genannt|erwähnt|aufgeführt|beschrieben|vermerkt|erklärt|erläutert|enthalten|aufgelistet)",
};
const FR = {
  sources: "(?:sources?|passages|extraits(?! d)|(?:passage|extrait)(?= ¤)|(?:documents|informations|pages|textes) (?:disponibles|consultée?s|fournie?s|dont je dispose))",
  page: "(?:pages?|site|documentation|informations)",
  info: "(?:information|précision|indication|mention|détail|renseignement)",
  said: "(?:précisé|indiqué|mentionné|décrit|expliqué|détaillé|spécifié|évoqué|abordé)e?s?",
  ask: "(?:si|quand|comment|quel\\w*|où|qui|ce que|combien|à quel\\w*|pourquoi)\\b",
};
const ES = {
  sources: "(?:fuentes?|pasajes?|fragmentos?|(?:documentos|páginas|textos|información) (?:disponibles?|consultad[ao]s?|que tengo))",
  page: "(?:páginas?|sitio|web|documentación|información)",
  info: "(?:información|datos|detalles|indicaci\\w+|referencias?|mención)",
  ask: "(?:si|cuándo|cómo|qué|cuál\\w*|dónde|quién\\w*|cuánt\\w*|a partir)\\b",
};
const PT = {
  sources: "(?:fontes?|trechos?|(?:documentos|páginas|textos|informações) (?:disponíveis|consultad[ao]s|que tenho))",
  page: "(?:páginas?|site|sítio|documentação|informações)",
  info: "(?:informaç|dados|detalhes|indicaç|referênci|menção)",
  said: "(?:indicad|especificad|mencionad|descrit|explicad|detalhad|esclarecid|referid|informad)[oa]s?",
  ask: "(?:se|quando|como|que|qual|quais|onde|quem|quant\\w+|a partir)\\b",
};
const RO = {
  sources: "(?:surs\\w*|fragment\\w*|pasaj\\w*|(?:informațiile|paginile|documentele|textele) (?:disponibile|consultate|pe care le am))",
  page: "(?:pagin\\w*|site\\w*|documentați\\w*|informațiile)",
  info: "(?:informați|detalii|mențiun|indicați|precizăr)",
  said: "(?:precizat|menționat|indicat|specificat|descris|explicat|detaliat|trecut)[ăe]?",
  ask: "(?:dacă|când|cum|ce|care|unde|cine|cât\\w*|până când)\\b",
};
const SL = {
  sources: "(?:vir(?:i|ih|u|ov)|odlomk\\w*|razpoložljiv\\w+ (?:informacij\\w*|podatk\\w*|stran\\w*|gradiv\\w*))",
  page: "(?:stran(?:i|eh)?|spletišč\\w*|dokumentacij\\w*|informacij\\w*)",
  info: "(?:podatk|podatek|informacij|navedb|omemb)",
  said: "(?:naveden|omenjen|opisan|določen|pojasnjen|zapisan|razložen)[aoie]?",
  ask: "(?:ali|kdaj|kako|kaj|kater\\w*|kje|kdo|koliko)\\b",
};
const SQ = {
  sources: "(?:burim\\w*|fragment\\w*|(?:informacionet|faqet|dokumentet|tekstet) (?:e )?(?:disponueshme|që kam))",
  page: "(?:faqj?[aeo]\\w*|sajt\\w*|dokumentacion\\w*|informacion(?:i|et))",
  info: "(?:informacion|të dhëna|detaje|hollësi|tregues)",
  said: "(?:përmendur|treguar|specifikuar|shënuar|përcaktuar|saktësuar|shpjeguar|përshkruar)",
  ask: "(?:nëse|kur|si|çfarë|cil\\w*|ku|kush|sa)\\b",
};
const UK = {
  sources: "(?:джерел\\w*|уривк\\w*|(?:доступн|наявн)\\w+ (?:інформаці|матеріал|сторін|документ)\\w*)",
  page: "(?:сторін\\w*|сайт\\w*|документаці\\w*)",
  info: "(?:інформації|даних|відомостей|вказівок|згадки)",
  said: "(?:вказан|зазначен|описан|згадан|наведен|уточнен)[оиаі]",
  ask: "(?:чи|коли|як\\w*|що|де|хто|скільки)\\b",
};
const AR = {
  sources: "(?:المصادر|المصدر|المقاطع|النصوص المتاحة|المعلومات المتاحة|المعلومات المتوفرة)",
  page: "(?:الصفحة|الصفحات|الموقع|الوثائق المتاحة)",
  info: "(?:معلومات|معلومة|تفاصيل|إشارة|اشارة|ذكر|بيانات)",
  says: "(?:تذكر|يذكر|توضح|يوضح|تحدد|يحدد|تشير|يشير|تبين|يبين|تصف|يصف|تتطرق|يتطرق|تنص|تتناول|يتناول|تشرح|يشرح)",
  ask: "(?:ما إذا|متى|كيف|ما|من|أين|كم|هل|إن)\\b",
};

const LACKS: Readonly<Record<string, RegExp>> = {
  it: compile([
    `\\b${IT.sources}~\\bnon (?:mi |ne |lo |si )?(?:\\w+mente )?(?:indica|riporta|specifica|precisa|conten|contien|menziona|dic(?:e|ono)|descriv|spiega|cita|fornisc|chiarisc|parla|tratta|elenca|fa(?:nno)? (?:riferimento|cenno)|d(?:à|anno)\\b|copr|includ|rispond)`,
    `\\b${IT.page}~\\bnon (?:mi |ne |lo )?(?:\\w+mente )?(?:indica|riporta|specifica|precisa|menziona|dic(?:e|ono)|descriv|spiega|chiarisc|fa(?:nno)? (?:riferimento|cenno))`,
    `\\b${IT.page}~\\bnon (?:conten|contien|fornisc|d(?:à|anno)\\b|offr)\\w*(?: \\w+)? ${IT.info}`,
    `\\b(?:nell[ae]|nei|nel|sull?|sull[ae]|dall[ae]|dai|dal|tra (?:le|i)|fra (?:le|i)|in (?:queste|questa|questi)) (?:\\w+ ){0,2}?(?:${IT.sources}|${IT.page})~\\bnon (?:è|sono|viene|vengono|risulta|risultano)(?: \\w+){0,2}? ${IT.said}\\b`,
    `\\b(?:nelle|nei|dalle|dai|tra (?:le|i)|fra (?:le|i)) (?:\\w+ ){0,2}?(?:${IT.sources}|informazioni)~\\bnon (?:c'è|ci sono|trovo|compare|compaiono|figura|figurano|risulta|risultano)\\b`,
    `\\bnon (?:è|sono|viene|vengono|risulta|risultano)(?: \\w+){0,2}? (?:${IT.said}|present[ei]|disponibil[ei])\\b~\\b(?:nell[ae]|nei|nel|sul|sulla|dal|dall[ae]|tra le|fra le) (?:\\w+ ){0,2}?(?:${IT.sources}|${IT.page})`,
    `(?<!\\b(?:sul|nel|sull\\w+|nell\\w+|nei|negli)\\b[^.]*)\\bnon (?:è|sono|viene|vengono) (?:\\w+mente )?${IT.said}(?:$| ${IT.ask})`,
    `\\b${IT.info}\\w*\\b~\\bnon (?:è|sono) (?:\\w+ )?(?:present|disponibil|inclus|contenut)\\w+(?! (?:online|sul portale|al telefono))`,
    `\\bnon (?:c'è|ci sono|esist\\w+|risulta|risultano|compa\\w+|sono (?:disponibili|presenti|riportate|indicate|fornite))(?: \\w+)?? ${IT.info}\\w*\\b(?! (?:da|aggiuntiv\\w+ da)\\b)`,
    `\\bnessun\\w* (?:\\w+ )?${IT.info}\\w* (?:su|sul\\w*|riguard\\w+|in merito|relativ\\w+|circa|a proposito)\\b`,
    `\\bmanca(?:no)? (?:\\w+[' ])?(?:\\w+ )?${IT.info}`,
    "\\bnon (?:conosco|ho (?:il|lo|la|i|gli|le|l'|un|una|quest[aoie]?)\\b)",
    "\\bnon (?:so|saprei)\\b(?!~\\b(?:intend|riferi|cerch|vuo[il]|serv[ei]))",
    `\\bnon (?:posso|possiamo|riesco a|sono in grado di) (?:\\w+ )?(?:dir|conferma|risponder|indicar|precisar)\\w*(?: con \\w+)?(?:$| ${IT.ask})`,
    `\\bnon (?:ho|abbiamo) (?:\\w+mente )?(?:trovato|individuato|reperito|rintracciato|(?:\\w+ ){0,2}?(?:${IT.info}|dati\\b|elementi\\b))`,
    "\\bnon (?:sono|siamo) riuscit\\w a (?:trovar|individuar|reperir|ricavar)",
    "\\bnon (?:trovo|troviamo|riesco a (?:trovar|individuar|reperir|ricavar)|dispongo|disponiamo)",
  ]),
  en: compile([
    `\\b${EN.sources}\\b~\\b(?:do(?:es)?|did)(?: not|n't) (?:\\w+ )?(?:say|mention|describe|contain|include|specify|state|explain|cover|provide|give|indicate|list|address|tell|detail|set out|spell out|clarify|answer|go into)\\b`,
    `\\b${EN.page}\\b~\\b(?:do(?:es)?|did)(?: not|n't) (?:\\w+ )?(?:say|mention|describe|specify|state|explain|cover|indicate|tell|set out|spell out|clarify|go into)\\b`,
    `\\b${EN.page}\\b~\\b(?:do(?:es)?|did)(?: not|n't) (?:contain|include|provide|give|have|offer) (?:\\w+ )?${EN.info}\\b`,
    `\\b(?:${EN.sources}|${EN.page})\\b~\\b(?:says?|gives?|contains?|has|have|makes?) (?:nothing|no ${EN.info})\\b`,
    `\\b(?:is|are|was|were)(?: not|n't) (?:\\w+ )?(?:${EN.said}|included|found|available|listed)\\b~\\b(?:in|on|by|among|anywhere in) (?:the|my|any of|these|this|those) (?:\\w+ ){0,3}?(?:${EN.sources}|${EN.page}|information)\\b`,
    `(?<!\\b(?:on|in) (?:the|your|a|this)\\b[^.]*)\\b(?:is|are)(?: not|n't) (?:\\w+ )?(?:specified|mentioned|stated|spelled out|indicated)(?:$| ${EN.ask})`,
    `\\bthere(?: is|'s| are| was| were)(?: not any|n't any| no) (?:\\w+ )?${EN.info}\\b(?! to\\b)`,
    `\\bno (?:\\w+ )?${EN.info} (?:about|on|of|regarding|is (?:given|provided))\\b`,
    "\\bi (?:don't|do not) have (?:the|that|this|those|these|any|a|an)\\b",
    "\\bi (?:don't|do not) (?:\\w+ )?know\\b(?!~\\b(?:you mean|you are|you're|you need|you want|referring|looking))",
    `\\bi(?:'m| am)? (?:\\w+ )?(?:can't|cannot|can not|couldn't|unable to|not able to) (?:\\w+ )?(?:tell(?: you)?|say|confirm|answer)(?: for (?:sure|certain))?(?:$| ${EN.ask}| (?:this|it)\\b)`,
    "\\b(?:i|we)(?:'m| am| was| were|'ve| have)? (?:couldn't|could not|can't|cannot|can not|didn't|did not|don't|do not|wasn't able to|was not able to|not able to|unable to|haven't been able to|not been able to|weren't able to|were not able to)(?: \\w+)? (?:find|locate|have (?:\\w+ ){0,3}?(?:information|details|data|specifics|anything))\\b",
    "\\b(?:i|we)(?:'ve| have)? (?:have|found|see) (?:no|nothing)\\b",
  ]),
  de: compile([
    `\\b${DE.sources}\\b~\\b(?:enthalten|enthält|nennen|nennt|beschreiben|beschreibt|erwähnen|erwähnt|geben|gibt|sagen|sagt|machen|macht|erklären|erklärt|erläutern|erläutert|führen|führt|liefern|liefert)\\b~\\b(?:kein\\w*|nichts|nicht)\\b`,
    `\\b${DE.page}\\b~\\b(?:nennen|nennt|beschreiben|beschreibt|erwähnen|erwähnt|sagen|sagt|erklären|erklärt|erläutern|erläutert)\\b~\\b(?:kein\\w*|nichts|nicht)\\b`,
    `\\b${DE.page}\\b~\\b(?:enthalten|enthält|geben|gibt|machen|macht|liefern|liefert)\\b~\\bkein\\w* (?:\\w+ )?${DE.info}`,
    `\\b(?:enthalten|enthält|geben|gibt|machen|macht|liefern|liefert|nennen|nennt) (?:die|der|das|diese|meine) (?:\\w+ ){0,2}?(?:${DE.sources}|${DE.page})\\b~\\bkein\\w* (?:\\w+ )?${DE.info}`,
    `\\b(?:in|auf|aus) (?:den|der|dieser|diesen|meinen) (?:\\w+ ){0,3}?(?:${DE.sources}|${DE.page})\\b~\\b(?:nicht (?:\\w+ )?${DE.said}|nichts\\b|kein\\w* (?:\\w+ )?${DE.info})`,
    "\\b(?:geht|gehen|lässt sich|lassen sich)\\b~~\\bnicht (?:hervor|entnehmen)\\b",
    `\\b(?:es gibt|gibt es|finden sich|findet sich|liegen|liegt)\\b~\\bkein\\w* (?:\\w+ )?${DE.info}`,
    `^(?:leider )?keine (?:\\w+ )?${DE.info}\\w* (?:zu|zum|zur|über|dazu|darüber|hierzu|darauf)\\b`,
    `(?<!\\b(?:auf|im|in)\\b[^.]*)\\b(?:ist|sind|wird|werden)\\b~\\bnicht (?:\\w+ )?(?:angegeben|erwähnt|vermerkt|genannt)$`,
    `\\b(?:ich (?:habe|konnte|kann|finde|fand)|(?:habe|konnte|kann|finde) ich)\\b~~\\b(?:kein\\w* (?:\\w+ )?(?:${DE.info}|konkrete)|nichts\\b|nicht (?:gefunden|finden|entnehmen)\\b)`,
    "\\b(?:ich (?:habe|konnte)|(?:habe|konnte) ich)\\b~\\bkein\\w*\\b~\\b(?:gefunden|finden)\\b",
    "\\b(?:kenne ich|ich kenne)\\b~\\bnicht\\b|\\bmir\\b~\\bnicht bekannt\\b",
    "\\b(?:ich weiß|weiß ich)\\b~\\bnicht\\b(?!~\\b(?:meinen|meinst|gemeint|suchen|suchst))",
    "\\b(?:ich kann|kann ich)\\b~\\bnicht (?:\\w+ )?(?:sagen|beantworten|bestätigen|angeben|mitteilen)$",
  ]),
  fr: compile([
    `\\b${FR.sources}\\b~\\bn(?:e |')(?:\\w+ )?(?:mentionn|précis|indiqu|décri|contien|di[st]|donn|parl|expliqu|fourni|détaill|abord|évoqu|spécifi|répond|inclu|permett?(?:ent)? pas de (?:savoir|répondre|dire|connaître))`,
    `\\b${FR.page}\\b~\\bn(?:e |')(?:\\w+ )?(?:mentionn|précis|indiqu|décri|di[st]|expliqu|détaill|évoqu|spécifi)`,
    `\\b${FR.page}\\b~\\bn(?:e |')(?:contien|donn|fourni)\\w* (?:pas d'|pas de |aucune? )(?:\\w+ )?${FR.info}`,
    `\\b(?:dans|sur|parmi) (?:les?|la|ces|cette|mes) (?:\\w+ ){0,2}?(?:${FR.sources}|${FR.page})\\b~\\bn(?:'est|e sont) pas (?:\\w+ )?${FR.said}\\b`,
    `\\bn(?:'est|e sont) (?:pas |nulle part )(?:\\w+ )?${FR.said}\\b~\\b(?:dans|sur|par) (?:les?|la|ces|cette|mes) (?:\\w+ ){0,2}?(?:${FR.sources}|${FR.page})\\b`,
    `(?<!\\b(?:sur|dans)\\b[^.]*)\\bn(?:'est|e sont) pas (?:\\w+ )?(?:précisé|mentionné|spécifié|indiqué)e?s?(?:$| ${FR.ask})`,
    `\\bne figur\\w+ pas (?:dans|parmi) (?:les|mes) (?:\\w+ ){0,2}?(?:${FR.sources}|informations)\\b`,
    `\\b(?:il n'y a|on ne trouve|il n'existe) (?:pas d'|pas de |aucune? )(?:\\w+ )?${FR.info}`,
    `\\baucune? (?:\\w+ )?${FR.info}\\w*\\b~\\b(?:sur|concernant|relati\\w+|quant|à ce sujet|ne figure|n'est (?:\\w+ )?(?:disponible|donnée?|fournie?|indiquée?|précisée?))\\b`,
    `\\bje n'ai (?:\\w+ )?(?:pas (?:\\w+ )?(?:trouvé|pu trouver|réussi à trouver|d'(?:information|élément|indication)|de (?:détail|précision|renseignement))|rien trouvé|trouvé (?:aucune?|nulle)|aucune? (?:\\w+ )?(?:${FR.info}|élément))`,
    "\\bje ne (?:trouve|dispose|parviens)(?: \\w+)? (?:pas|aucune?|rien|d'aucune?)\\b",
    "\\bje ne connais pas\\b|\\bne m'(?:est|sont) pas connu",
    "\\bje ne (?:le )?sais (?:\\w+ )?pas\\b(?!~\\b(?:parle|voulez|veux|référ|cherche))",
    `\\bje ne (?:peux|suis)(?: \\w+)? pas(?: \\w+){0,5}? (?:dire|confirmer|répondre|indiquer|préciser)(?:$| ${FR.ask})`,
  ]),
  es: compile([
    `\\b${ES.sources}\\b~\\bno (?:me |lo |se |nos )?(?:indica|menciona|describe|contiene|especifica|dice|explica|recoge|detalla|aclara|precisa|informa|habla|aporta|facilita|señala|concreta|incluye|da(?:n)?\\b|responde)`,
    `\\b${ES.page}\\b~\\bno (?:me |lo |se |nos )?(?:indica|menciona|describe|especifica|dice|explica|detalla|aclara|señala|concreta)`,
    `\\b${ES.page}\\b~\\bno (?:contiene|aporta|facilita|ofrece|da)n?(?: \\w+)? ${ES.info}`,
    `\\bno (?:se )?(?:indica|menciona|especifica|explica|detalla|dice|aparece|figura|consta|está|están)(?:n)?\\b~\\ben (?:las?|los|el|mis|estas?) (?:\\w+ ){0,2}?(?:${ES.sources}|información|documentación)\\b`,
    `(?<!\\ben (?:el|la|su)\\b[^.]*)\\bno (?:se (?:especifica|menciona|detalla|indica)n?|está(?:n)? (?:\\w+ )?(?:especificad|indicad|mencionad|detallad)[oa]s?)(?:$| ${ES.ask})`,
    `\\bno (?:hay|existen?|aparecen?|figuran?|constan?|se (?:ofrecen?|incluyen?|dan?))(?: \\w+)?? ${ES.info}\\b(?! que (?:rellenar|aportar))`,
    "\\bno (?:he|hemos) (?:encontrado|podido encontrar|localizado|podido localizar|hallado|logrado encontrar)\\b",
    "\\bno (?:encuentro|encontré|logro encontrar|puedo encontrar|localizo)\\b",
    `\\bno (?:tengo|dispongo de|cuento con|dispongo)(?: \\w+){0,3}? ${ES.info}\\b`,
    "\\bno (?:conozco|tengo (?:el|la|los|las|es[ae]|est[ae]|ning[uú]n)\\b)",
    "\\b(?:no (?:lo )?sé|desconozco)\\b(?!~\\b(?:refier|quiere|busca|necesita))",
    `\\bno (?:\\w+ )?(?:puedo|sabría) (?:\\w+ )?(?:deci|confirma|responde|indica|precisa)\\w*(?:$| ${ES.ask})`,
  ]),
  pt: compile([
    `\\b${PT.sources}\\b~\\bnão (?:me |o |se )?(?:indica|menciona|descreve|cont[ée]m|especifica|diz|explica|informa|refere|esclarece|detalha|traz|fornece|aborda|apresenta|mostra|responde|inclu|dão\\b|dá\\b)`,
    `\\b${PT.page}\\b~\\bnão (?:me |o |se )?(?:indica|menciona|descreve|especifica|diz|explica|refere|esclarece|detalha)`,
    `\\b${PT.page}\\b~\\bnão (?:cont[ée]m|traz|fornece|dá|oferece)\\w*(?: \\w+)? ${PT.info}`,
    `\\b(?:nas?|nos?|nestas?|pelas?) (?:\\w+ ){0,2}?(?:${PT.sources}|${PT.page})\\b~\\bnão (?:é|são|está|estão|vem|vêm|foi|foram) (?:\\w+ )?${PT.said}\\b`,
    `\\bnão (?:é|são|está|estão|vem|vêm|foi|foram) (?:\\w+ )?${PT.said}\\b~\\b(?:nas?|nos?|nestas?|pelas?) (?:\\w+ ){0,2}?(?:${PT.sources}|${PT.page})\\b`,
    `(?<!\\bn[oa]s?\\b[^.]*)\\bnão (?:é|são|está|estão|vem|vêm) (?:\\w+ )?${PT.said}(?:$| ${PT.ask})`,
    `\\bnão (?:há|existem?|constam?|aparecem?|figuram?)(?: \\w+)?? ${PT.info}\\w*\\b(?! a (?:preencher|fornecer))`,
    `\\bnão (?:constam?|figuram?|aparecem?)\\b~\\b(?:nas|das) (?:\\w+ ){0,2}?(?:${PT.sources}|informações)\\b`,
    "\\bnão (?:encontrei|encontramos|encontro|consegui (?:encontrar|localizar)|localizei|achei|disponho de)\\b",
    `\\bnão (?:conheço|tenho (?:(?:os?|as?|ess[ae]|est[ae]|nenhum)\\b|(?:\\w+ ){0,3}?${PT.info}))`,
    "\\bnão (?:\\w+ )?sei\\b(?!~\\b(?:refere|quer|procura|precisa))",
    `\\bnão (?:\\w+ )?(?:posso|consigo|sei) (?:\\w+ )?(?:dizer|confirmar|responder|indicar|informar|precisar)(?:-\\w+)?(?:$| ${PT.ask})`,
  ]),
  ro: compile([
    `\\b${RO.sources}\\b~\\bnu (?:\\w+ )?(?:preciz|mențion|indic|specific|descri|conțin|spun|explic|ofer|detali|arat|includ|dau\\b|dă\\b|clarific|răspund)`,
    `\\b${RO.page}\\b~\\bnu (?:\\w+ )?(?:preciz|mențion|indic|specific|descri|spun|explic|clarific)`,
    `\\b${RO.page}\\b~\\bnu (?:conțin|ofer|dă|dau)\\w*(?: \\w+)? ${RO.info}`,
    `\\b(?:în|pe) (?:\\w+ ){0,2}?(?:${RO.sources}|${RO.page})\\b~\\bnu (?:este|e|sunt|apare|apar)\\b~\\b(?:${RO.said}\\b|${RO.info})`,
    `\\bnu (?:este|e|sunt) (?:\\w+ )?${RO.said}\\b~\\b(?:în|pe) (?:\\w+ ){0,2}?(?:${RO.sources}|${RO.page})\\b`,
    `(?<!\\b(?:pe|în)\\b[^.]*)\\bnu (?:este|e|sunt) (?:\\w+ )?(?:precizat|menționat|specificat|indicat)[ăe]?(?:$| ${RO.ask})`,
    `\\bnu (?:există|apar|sunt)(?: (?:disponibile|alte|nicio|niciun))? ${RO.info}`,
    "\\bnu (?:am (?:\\w+ )?(?:găsit|putut găsi|reușit să găsesc|identificat)|găsesc|pot găsi)\\b",
    `\\bnu (?:am|dețin|dispun de)(?: \\w+){0,2}? (?:${RO.info}|date\\b)`,
    "\\bnu cunosc\\b",
    "\\bnu știu\\b(?!~\\b(?:refer|dori|căuta|cauți))",
    `\\bnu (?:\\w+ )?pot (?:să )?(?:\\w+ )?(?:spun|confirm|răspund|preciz|indic)\\w*(?:$| ${RO.ask})`,
  ]),
  sl: compile([
    `\\b${SL.sources}\\b~\\bne (?:\\w+ )?(?:navaja|omenja|opisuj|vsebuj|pove|pojasn|določa|pravi|podaja|zajema|razlaga|odgovarja|obravnava|govori)`,
    `\\b${SL.page}\\b~\\bne (?:\\w+ )?(?:navaja|omenja|opisuj|pove|pojasn|razlaga)`,
    `\\b${SL.page}\\b~\\bne (?:vsebuj|ponuja|daje)\\w*(?: \\w+)? ${SL.info}`,
    `\\b(?:v|na|iz) (?:\\w+ ){0,2}?(?:${SL.sources}|${SL.page})\\b~\\b(?:ni|niso)\\b~\\b(?:${SL.said}\\b|${SL.info}|razvidn)`,
    `\\b(?:ni|niso)\\b(?: \\w+){0,2}? ${SL.said}\\b~\\b(?:v|na) (?:\\w+ ){0,2}?(?:${SL.sources}|${SL.page})\\b`,
    `(?<!\\b(?:na|v)\\b[^.]*)\\b(?:ni|niso) (?:\\w+ )?(?:naveden|omenjen)[aoie]?(?:$| ${SL.ask})`,
    `\\b(?:ni|niso)(?: \\w+)? ${SL.info}\\w*\\b`,
    "\\b(?:nisem|nismo)(?: \\w+){0,8}? (?:naš(?:el|la|li)|zasledil\\w?|uspel\\w? najti)\\b|\\b(?:našel|našla) nisem\\b|\\bne najdem\\b",
    "\\bne poznam\\b|\\bnimam\\b",
    "\\bne vem\\b(?!~\\b(?:mislite|misliš|iščete|iščeš))",
    `\\bne (?:morem|znam)(?: \\w+){0,3}? (?:povedati|potrditi|odgovoriti|navesti)(?:$| ${SL.ask})`,
  ]),
  sq: compile([
    `\\b${SQ.sources}\\b~\\bnuk (?:e |i |më )?(?:përmend|trego|thotë|thonë|përshkrua|përmba|specifik|jep|japin|shpjego|saktëso|përcakto|flet|flasin|sqaro|kanë informacion|ka informacion)`,
    `\\b${SQ.page}\\b~\\bnuk (?:e |i |më )?(?:përmend|trego|thotë|thonë|përshkrua|specifik|shpjego|saktëso|sqaro|kanë informacion|ka informacion)`,
    `\\bnuk (?:është|janë) (?:\\w+ )?${SQ.said}\\b~\\b(?:në|nga) (?:\\w+ ){0,2}?(?:${SQ.sources}|${SQ.page})\\b`,
    `\\bnë (?:\\w+ ){0,2}?(?:${SQ.sources}|${SQ.page})\\b~\\bnuk (?:përmend|trego|specifiko|jep|shpjego|përshkru|gjend|thuhet|figuro|ka\\b|është|janë|saktëso)`,
    `\\bnuk (?:përmend|trego|specifiko|jep|shpjego|përshkru|thu|figuro|saktëso)\\w*(?:et|en|het|hen|n)\\b~\\bnë (?:\\w+ ){0,2}?(?:${SQ.sources}|${SQ.page})\\b`,
    `(?<!\\bnë\\b[^.]*)\\bnuk (?:(?:është|janë) (?:\\w+ )?${SQ.said}|përmendet|specifikohet|saktësohet)(?:$| ${SQ.ask})`,
    `\\bnuk (?:ka|kam|gjenden|jepen|ekzistojnë)(?: \\w+){0,2}? ${SQ.info}`,
    "\\bnuk (?:gjeta|gjej|gjetëm|kam gjetur|arrita të gjej|munda të gjej|mund të gjej|po gjej)\\b",
    "\\bnuk (?:e )?di\\b(?!~\\b(?:parasysh|fjalën|kërko))",
    `\\bnuk mund (?:të|t'(?:ju|jua|i|ia)) (?:\\w+ ){0,3}?(?:them|konfirmoj|përgjigjem|tregoj)(?:$| ${SQ.ask})`,
  ]),
  uk: compile([
    `\\b(?:${UK.sources}|${UK.page})\\b~\\bне (?:\\w+ )?(?:вказ|зазнач|опис|згаду|поясн|повідомл|уточн|говор|йдеться|розповід)`,
    `\\b${UK.sources}\\b~\\bне (?:\\w+ )?(?:міст|навод|навед|відповіда|дає|дають)`,
    `\\b${UK.page}\\b~\\bне (?:міст|дає|дають)\\w*(?: \\w+)? ${UK.info}`,
    `\\bне (?:${UK.said}|згадується|йдеться)\\b~\\b(?:у|в|на) (?:\\w+ ){0,2}?(?:${UK.sources}|${UK.page})\\b`,
    `(?<!\\b(?:на|у|в)\\b[^.]*)\\bне (?:вказан|зазначен|уточнен|згадан)[оиаі](?:$| ${UK.ask})`,
    `\\b(?:немає|нема|відсутн\\w+|бракує)(?: \\w+)? ${UK.info}\\b`,
    `\\b${UK.info}(?: \\w+){0,3}? (?:немає|нема|відсутн\\w+)`,
    "\\bнічого не (?:сказано|знайдено|вказано|йдеться)\\b",
    "\\bне (?:знайш\\w+|знаходжу|вдалося знайти|можу знайти|зміг знайти|змогла знайти)\\b",
    "\\bне маю\\b",
    "\\bне знаю\\b(?!~\\b(?:увазі|шукаєте|йдеться))",
    `\\bне можу (?:\\w+ ){0,3}?(?:сказати|підтвердити|відповісти|повідомити|назвати|уточнити)(?:$| ${UK.ask})`,
  ]),
  ar: compile([
    `${AR.sources}~(?:لا|لم) (?:\\w+ )?(?:${AR.says}|تتضمن|يتضمن|تحتوي|يحتوي|ترد|يرد|تقدم|تجيب)`,
    `${AR.page}~(?:لا|لم) (?:\\w+ )?${AR.says}`,
    `(?:لا|لم) (?:${AR.says}|تتضمن|تحتوي|تقدم) (?:\\w+ )?${AR.sources}`,
    `(?:لا|لم) ${AR.says} (?:\\w+ )?${AR.page}`,
    `(?:لا|لم) (?:توجد|يوجد|تتوفر|يتوفر|تتوافر|ترد|يرد)(?: (?!لديك|لك)\\w+){0,2}? ${AR.info}`,
    `(?:لم|لا) (?:يرد|ترد|يذكر|تذكر|يُذكر|تُذكر|يتم)~(?:في|ضمن) (?:هذه )?(?:${AR.sources}|${AR.page})`,
    `غير (?:مذكور|موضح|محدد|وارد|متوفر)ة?~(?:في|ضمن) (?:هذه )?(?:${AR.sources}|${AR.page})`,
    `(?<!(?:في|على) [^.]*)غير (?:مذكور|موضح|وارد)ة?(?:$| ${AR.ask})`,
    "(?:لم أجد|لم أعثر|لم أتمكن من (?:العثور|إيجاد)|لا أجد|لا تتوفر لدي\\b|لا (?:توجد|يوجد) لدي\\b|ليست? لدي\\b|لا أملك(?: \\w+)? (?:معلومات|تفاصيل))",
    "لا (?:أعرف|أعلم|أدري)(?!~(?:تقصد|تعني|تبحث))",
    `(?:لا أستطيع|لا يمكنني|لا أقدر)(?: \\w+)? (?:إخبارك|تأكيد|الإجابة|تحديد|القول)(?:$| ${AR.ask}| (?:ذلك|هذا))`,
  ]),
  ja: compile([
    "(?:情報|記載|説明|案内|記述|言及|回答)(?:は|が|も|を)?(?:特に|一切|まったく)?(?:見つかりません|見つけられません|ありません|ございません|見当たりません|確認できません|含まれていません|なく、)",
    // «カードに住所は記載されていません»: another thing, not a page, does not show it.
    "(?<!(?<!ページ|資料|情報|情報源|サイト|案内|説明|出典|¤)に[^。]*)(?:記載され|載って|書かれて|触れられて|示されて|明記され|説明され|掲載され|記されて)て?い?(?:ません|ない|おりません|いません)",
    "(?:見つかりませんでした|見つけられませんでした|確認できませんでした|わかりません|分かりません|わかりかねます|分かりかねます)",
    "(?:お答え|お伝え|ご案内|確認)(?:が)?でき(?:ません|かねます|ておりません|ていません)|把握して(?:おりません|いません)",
  ]),
  zh: compile([
    "(?<![您你])(?:没有|没能|未能|未|没)(?:在[^。！？；：，]{0,20})?(?:找到|查到|查询到|检索到|发现)",
    "(?:找|查)不到",
    "(?:资料|来源|文档|信息|页面|网页|网站)[^。！？；：]{0,20}?(?:没有|并未|并没有|未|没)(?:明确|具体|直接)?(?:提到|提及|说明|写明|列出|介绍|给出|注明|涉及|标明|指出|写|讲|回答)",
    "(?:资料|来源|页面|网页|网站)[^。！？；：]{0,20}?(?:没有|并无|未|没)(?:包含|提供|给出)?[^。！？；：，]{0,10}?(?:信息|说明|介绍)",
    "^(?:目前|现有|这里)?(?:没有|并无|暂无|缺少)[^。！？；：，]{0,15}?(?:信息|资料|说明|介绍)(?!也|的情况)",
    "我(?:也|暂时|目前|这边)?(?:不(?:知道|清楚|确定)|无法(?:确认|确定|回答|告诉|告知|说明)|没有[^。！？；：，]{0,15}?(?:信息|资料))(?!~(?:您|你)(?:是)?(?:指|想|要|问))",
  ]),
};

/** A heading, or a bold title on a line of its own, before the answer. */
const TITLE = /^(?:#{1,6}\s.*|\*\*[^*]+\*\*:?|__[^_]+__:?)$/u;
/** A greeting, a thank-you or an apology that opens an answer, in a sentence of its own. */
const COURTESY =
  /^(?:mi (?:di)?spiace|(?:sono )?spiacente|purtroppo|buon|ciao|salve|grazie|gentile|certo|hello|hi\b|hey|good|sorry|i'm sorry|i am sorry|i'm afraid|unfortunately|thank|hallo|guten|(?:es )?tut mir|leider|entschuldig|danke|vielen dank|bonjour|bonsoir|(?:je suis )?désolé|malheureusement|merci|hola|buen|lo siento|lamentablemente|gracias|olá|lamento|infelizmente|desculp|sinto|bom |boa |obrigad|bună|îmi pare|ne pare|din păcate|mulțum|pozdrav|živjo|žal|dober|hvala|oprost|përshëndetje|më vjen|fatkeqësisht|faleminderit|вітаю|добр|на жаль|вибач|перепрош|дякую|مرحب|أهل|و?عليكم|السلام|عذر|آسف|للأسف|شكر|こんにちは|申し訳|すみません|恐れ入|残念|ありがとう|お問い合わせ|你好|您好|抱歉|很抱歉|非常抱歉|对不起|不好意思|感谢|谢谢|很遗憾)/u;
/** Yes or no before anything else: the question was answered. */
const YES_OR_NO = /^(?:sì|si|no|yes|ja|nein|oui|non|sí|sim|não|da|nu|po|jo|так|ні|نعم|لا|はい|いいえ|是的|不是|可以|不可以)\s*[,.،、，。:!–—-]/u;
/**
 * What the sources do not name when nothing limits what was asked: «le fonti non indicano limiti di età» says that anybody
 * may apply, which is an answer.
 */
const LIMIT =
  /^[^.!?;:。！？；：,،、，]{0,40}?(?:limit|obbligh|obbligo|vincol|diviet|restrizion|eccezion|restriction|obligation|exception|grenze|beschränkung|pflicht|verbot|ausnahme|interdiction|límite|restricc|obligaci|prohibici|excepci|restriç|obrigaç|proibiç|exceç|restricți|obligați|interdicți|excepți|omejit|obveznost|prepoved|izjem|kufi|detyrim|ndalim|përjashtim|обмежен|заборон|обов'яз|винят|قيود|قيد |استثناء|حظر|限制|例外|制限|禁止)/u;
/** «Se la pagina non risponde…»: a condition, not a finding. */
const CONDITION = /^(?:(?:se|if|when|wenn|falls|si|dacă|če|nëse|якщо|إذا)(?!\p{L})[^,،]*|(?:如果|若|もし).*)$/u;
/** A page named by its citation before the lack («ページ[1]には…», «资料[1]没有…»): the subject, not a fact with its source. */
const CITED_PAGE = /(?:ページ|資料|情報源?|出典|サイト|页面|网页|资料|来源|文档|信息|الصفحة|المصدر)\s*¤/gu;
/** «But», by language: what comes after it, in group 1. */
const but = (...words: string[]) => compile([`(?:${words.join("|")})(.*)$`]);
const BUT: Readonly<Record<string, RegExp>> = {
  it: but("\\b(?:ma|però|tuttavia)\\b"),
  en: but("\\b(?:but|however|though|although)\\b"),
  de: but("\\b(?:aber|jedoch|allerdings)\\b"),
  fr: but("\\b(?:mais|cependant|toutefois)\\b"),
  es: but("\\b(?:pero|aunque|sin embargo)\\b"),
  pt: but("\\b(?:mas|porém|contudo)\\b"),
  ro: but("\\b(?:dar|însă)\\b"),
  sl: but("\\b(?:vendar|ampak|toda)\\b"),
  sq: but("\\b(?:por|megjithatë)\\b"),
  uk: but("\\b(?:але|проте|однак)\\b"),
  ar: but("لكن", "إلا أن"),
  ja: but("ですが", "ますが", "んが"),
  zh: but("但", "不过", "然而"),
};
/** A phone number says whom to ask, not what was asked. */
const PHONE = /\+?\d[\d\s/.-]{5,}\d/gu;
const YEAR = /(?<!\d)(?:19|20)\d\d(?!\d)/g;
const figure = (text: string) => /\d/.test(text.replace(PHONE, "").replace(YEAR, ""));
const ASKS = /[?？؟]$/u;
/** Words quoted from a page or a screen are not the answer's own («the message "not found" means…»). */
const QUOTED = /[«“"„「『][^«»“”"„「」『』\n]*[»”"“」』]/gu;
/** A citation such as [1] or [2, 3], as `¤`. */
const MARKER = /\[\d+(?:\s*[,–-]\s*\d+)*\]/gu;

/** The first sentence that says something: after a title line, a greeting or an apology on its own, and the question said again («The fee? …»). */
function openingOf(text: string, language: string): string {
  const lines = text.normalize("NFC").replace(MARKER, "¤").replace(/[’ʼ]/g, "'").replace(QUOTED, "…").split(/\n+/).map((l) => l.trim()).filter(Boolean);
  while (lines.length > 1 && TITLE.test(lines[0]!)) lines.shift();
  const sentences = lines.slice(0, 3).flatMap((line) => {
    const at = [0, ...sentenceEnds(line, language).filter((e) => e < line.length), line.length];
    return at.slice(1).map((e, i) => line.slice(at[i]!, e).replace(/[*_`]+/g, "").replace(/\s+/g, " ").trim().toLowerCase());
  }).filter(Boolean);
  const first = sentences.findIndex((s, i) => i >= 2 || s.includes("¤") || s.length > 80 || !(COURTESY.test(s) || ASKS.test(s)));
  return sentences[first < 0 ? sentences.length - 1 : first] ?? "";
}

/** Whether the answer's opening says that the sources lack what was asked (see the file's comment). `language`: the answer's. */
export function saysSourcesLack(text: string, language: string): boolean {
  const lacks = Object.hasOwn(LACKS, language) ? LACKS[language]! : null;
  const opening = lacks ? openingOf(text, language) : "";
  // A courtesy that goes on («Mi dispiace, le fonti…») is read with the rest of its sentence.
  const said = opening && lacks!.exec(opening);
  if (!said || YES_OR_NO.test(opening) || ASKS.test(opening)) return false;
  if (CONDITION.test(opening.slice(0, said.index + said[0].length))) return false;
  // Something said before it: a fact with its citation, a figure, or «… but it is not specified». An apology is not.
  const before = opening.slice(0, said.index).replace(CITED_PAGE, "");
  const conceded = BUT[language]!.test(`${before}…`) && !COURTESY.test(before);
  if (conceded || before.includes("¤") || figure(before) || figure(said[0])) return false;
  const rest = opening.slice(said.index + said[0].length);
  if (LIMIT.test(rest.replace(/^\p{L}+/u, ""))) return false;
  // After «but», a figure with its citation is what was asked, or close to it: «non ho trovato l'orario estivo, ma apre alle 9 [1]».
  const added = BUT[language]!.exec(rest)?.[1] ?? "";
  return !(added.includes("¤") && (figure(added) || YES_OR_NO.test(added.trim())));
}
