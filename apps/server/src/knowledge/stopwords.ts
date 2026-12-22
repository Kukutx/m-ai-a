/**
 * Words of a question that carry no topic, per language: articles, prepositions, pronouns and
 * possessives, auxiliary and modal verbs, question words, greetings and fillers ("information",
 * "invece", "allora", "instead": "e lunedì invece?" asks about Monday).
 * Judging how well a passage fits a question (answers that only quote passages) and a short follow-up's
 * own words (runs/assist.ts) leave them out, so "voglio iscrivere mio figlio alla mensa" counts
 * "iscrivere", "figlio" and "mensa". All languages apply to every question (its language is not known
 * there): a word that is a topic in one of them stays out of the lists ("son", "car", "mes", "may",
 * "via", "ora", "tag"); "poi" is listed although "POI" can name points of interest, since "e poi…?" is
 * far more common in questions (the keyword search still finds such pages). Lowercase; a form without
 * accents is left out too. Words of one letter never count.
 */
export const STOP_WORDS: Readonly<Record<string, readonly string[]>> = {
  it: [
    "alcuni", "alcune", "diversi", "diverse", "vari", "varie", "parecchi", "parecchie",
    "il", "lo", "la", "le", "gli", "un", "uno", "una",
    "di", "da", "in", "con", "su", "per", "tra", "fra",
    "del", "dello", "della", "dei", "degli", "delle", "dell", "al", "allo", "alla", "ai", "agli", "alle", "all",
    "dal", "dallo", "dalla", "dai", "dagli", "dalle", "dall", "nel", "nello", "nella", "nei", "negli", "nelle", "nell",
    "sul", "sullo", "sulla", "sui", "sugli", "sulle", "sull", "col", "coi",
    "io", "tu", "lui", "lei", "noi", "voi", "loro", "mi", "ti", "si", "ci", "vi", "ne", "me", "te", "se", "ce", "ve", "li",
    "mio", "mia", "miei", "mie", "tuo", "tua", "tuoi", "tue", "suo", "sua", "suoi", "sue",
    "nostro", "nostra", "nostri", "nostre", "vostro", "vostra", "vostri", "vostre",
    "questo", "questa", "questi", "queste", "quello", "quella", "quelli", "quelle", "quel", "quei", "quegli", "quest", "quell",
    "ed", "od", "ma", "che", "perché", "però", "quindi", "anche", "oppure", "né", "cioè",
    "come", "cosa", "chi", "quale", "quali", "qual", "quando", "dove", "quanto", "quanta", "quanti", "quante",
    "è", "sono", "sei", "siamo", "siete", "era", "erano", "essere", "ho", "hai", "ha", "abbiamo", "avete", "hanno", "avere",
    "posso", "puoi", "può", "possiamo", "potete", "possono", "potrei", "potrebbe",
    "devo", "devi", "deve", "dobbiamo", "dovete", "devono", "dovrei", "vorrei", "voglio", "vuoi", "vuole", "vogliamo", "volete", "vogliono",
    "fare", "faccio", "fai", "fa", "facciamo", "serve", "servono", "bisogna", "bisogno", "occorre", "sapere", "sai", "sapete", "dire",
    "ciao", "salve", "buongiorno", "buonasera", "grazie", "prego", "scusi", "scusate", "favore", "gentilmente", "cortesemente",
    "qualche", "qualcosa", "tutto", "tutti", "tutta", "tutte", "molto", "più", "già", "ancora", "solo", "non", "no", "sì", "ecco",
    "stesso", "stessa", "altro", "altra", "altri", "altre", "ogni", "info", "informazione", "informazioni",
    "invece", "allora", "poi", "dunque", "comunque",
  ],
  en: [
    "several", "few", "many",
    "a", "an", "the", "and", "or", "but", "if", "then", "so", "as", "at", "by", "for", "from", "in", "into", "of", "on", "to",
    "with", "without", "about", "than", "too", "very", "also", "just", "only", "even", "here", "there", "now",
    "this", "that", "these", "those", "i", "me", "my", "mine", "you", "your", "yours", "we", "us", "our", "ours",
    "they", "them", "their", "he", "him", "his", "she", "her", "it", "its",
    "what", "which", "who", "whom", "whose", "when", "where", "why", "how",
    "is", "are", "was", "were", "be", "been", "am", "do", "does", "did", "have", "has", "had",
    "can", "could", "will", "would", "shall", "should", "might", "must", "need", "want", "like", "get", "make", "know", "tell", "find", "help",
    "please", "thanks", "thank", "hello", "hi", "hey", "any", "some", "all", "each", "every", "no", "not", "yes", "ok", "okay", "info", "information",
    "instead",
  ],
  es: [
    "varios", "varias", "algunos", "algunas",
    "el", "la", "los", "las", "lo", "un", "una", "unos", "unas", "de", "del", "al", "en", "con", "por", "para", "sin", "sobre", "entre", "hasta", "desde",
    "y", "ni", "pero", "que", "qué", "como", "cómo", "cuál", "cuáles", "cuándo", "cuando", "dónde", "donde", "quién", "quien", "quiénes",
    "cuánto", "cuánta", "cuántos", "cuántas", "porque",
    "es", "está", "están", "ser", "estar", "soy", "eres", "somos", "fue", "hay", "he", "has", "ha", "hemos", "han",
    "tengo", "tiene", "tienen", "puedo", "puede", "puedes", "podemos", "pueden", "podría", "quiero", "quiere", "quieres", "queremos", "quisiera",
    "necesito", "necesita", "debo", "debe", "deben", "hacer", "hago", "hace", "saber",
    "mi", "mis", "tu", "tus", "su", "sus", "nuestro", "nuestra", "nuestros", "nuestras", "me", "te", "se", "nos", "os", "le", "les",
    "yo", "tú", "usted", "ustedes", "él", "ella", "ellos", "ellas", "este", "esta", "estos", "estas", "ese", "esa", "esos", "esas",
    "aquí", "allí", "ahí", "muy", "también", "sólo", "ya", "no", "sí", "hola", "gracias", "buenos", "buenas", "favor", "algo", "información",
    "entonces", "pues",
  ],
  fr: [
    "plusieurs", "quelques",
    "le", "la", "les", "un", "une", "des", "du", "de", "au", "aux", "en", "dans", "par", "pour", "sur", "sous", "avec", "sans", "chez", "entre",
    "et", "ou", "mais", "donc", "ni", "que", "qu", "qui", "quoi", "quel", "quelle", "quels", "quelles", "quand", "où", "comment", "combien", "pourquoi",
    "est", "sont", "être", "suis", "es", "sommes", "êtes", "été", "ai", "as", "avons", "avez", "ont", "avoir",
    "puis", "peux", "peut", "pouvons", "pouvez", "peuvent", "pourrais", "pourrait", "veux", "veut", "voulons", "voulez", "veulent", "voudrais",
    "dois", "doit", "devons", "devez", "faut", "faire", "fais", "fait", "savoir",
    "je", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "me", "te", "se", "moi", "toi", "lui", "leur", "leurs",
    "mon", "ma", "ton", "ta", "tes", "sa", "ses", "notre", "nos", "votre", "vos", "ce", "cet", "cette", "ces", "ceci", "cela", "ça",
    "ici", "là", "très", "aussi", "seulement", "déjà", "encore", "ne", "pas", "plus", "non", "oui", "bonjour", "bonsoir", "merci", "svp", "plaît",
    "information", "informations", "alors", "plutôt",
  ],
  de: [
    "mehrere", "einige", "wenige",
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "eines", "und", "oder", "aber", "wenn", "dann", "als",
    "wie", "was", "wer", "wen", "wem", "wessen", "wo", "wann", "warum", "wieso", "weshalb", "welche", "welcher", "welches", "welchen", "welchem", "woher", "wohin",
    "ist", "sind", "war", "waren", "bin", "bist", "sein", "seid", "habe", "hast", "hat", "haben", "hatte",
    "kann", "kannst", "können", "könnte", "könnten", "muss", "musst", "müssen", "soll", "sollte", "will", "willst", "wollen", "möchte", "möchten",
    "darf", "dürfen", "werden", "wird", "würde", "gibt", "geben", "wissen", "machen",
    "ich", "du", "er", "sie", "es", "wir", "ihr", "mich", "mir", "dich", "dir", "uns", "euch", "sich",
    "mein", "meine", "meinen", "meinem", "meiner", "dein", "deine", "seine", "ihre", "unser", "unsere", "euer", "eure",
    "meines", "deinen", "deinem", "deiner", "seinen", "seinem", "seiner", "ihren", "ihrem", "ihrer", "unseren", "unserem", "unserer", "euren",
    "dieser", "diese", "dieses", "diesen", "diesem", "fürs", "ans", "aufs", "ums",
    "zu", "zum", "zur", "im", "am", "an", "auf", "aus", "bei", "mit", "nach", "von", "vor", "für", "über", "unter", "durch", "ohne", "um", "bis", "seit",
    "nicht", "kein", "keine", "keinen", "ja", "nein", "auch", "nur", "noch", "schon", "sehr", "hier", "dort", "da", "jetzt",
    "bitte", "danke", "hallo", "guten", "info", "infos", "information", "informationen", "stattdessen",
  ],
  pt: [
    "vários", "várias", "alguns", "algumas",
    "o", "os", "as", "um", "uma", "uns", "umas", "do", "da", "dos", "das", "em", "no", "na", "nos", "nas", "num", "numa", "ao", "aos", "à", "às",
    "pelo", "pela", "pelos", "pelas", "para", "com", "sem", "sobre", "entre", "até", "ou", "mas", "que", "quê", "como", "qual", "quais",
    "quando", "onde", "quem", "quanto", "quanta", "quantos", "quantas", "porque", "porquê",
    "é", "são", "está", "estão", "ser", "estar", "sou", "foi", "há", "tenho", "tem", "têm", "ter",
    "posso", "pode", "podem", "podemos", "poderia", "quero", "quer", "queremos", "queria", "gostaria", "preciso", "precisa", "devo", "deve",
    "fazer", "faço", "faz", "saber",
    "meu", "minha", "meus", "minhas", "teu", "tua", "seu", "sua", "seus", "suas", "nosso", "nossa", "me", "te", "se", "lhe", "lhes",
    "eu", "tu", "você", "vocês", "ele", "ela", "eles", "elas", "este", "esta", "estes", "estas", "esse", "essa", "esses", "essas", "isto", "isso",
    "aqui", "ali", "lá", "muito", "também", "só", "já", "não", "sim", "olá", "obrigado", "obrigada", "bom", "boa", "algum", "alguma",
    "informação", "informações", "então",
  ],
};

/**
 * Chinese and Japanese, written without spaces: stop sequences and single stop characters are cut
 * out of a run of characters before it is split into character pairs ("我想给孩子报名" keeps
 * "给孩子报名"). Single characters only where they are almost never part of a word (not 在 of 在线,
 * 请 of 申请, 可 of 许可). A run with kana is Japanese; any other run of Han characters is Chinese.
 */
export const CJK_STOP: Readonly<Record<"zh" | "ja", { sequences: readonly string[]; characters: readonly string[] }>> = {
  zh: {
    sequences: [
      "怎么办", "怎么样", "怎么", "怎样", "如何", "为什么", "什么", "哪里", "哪儿", "哪个", "哪些", "可以", "能否", "是否", "能不能", "可不可以",
      "有没有", "是不是", "请问", "你好", "您好", "谢谢", "我想", "我要", "我们", "你们", "他们", "她们", "一下", "一个", "这个", "那个",
      "这些", "那些", "需要", "应该", "的话",
      "怎麼辦", "怎麼樣", "怎麼", "為什麼", "什麼", "哪裡", "哪個", "請問", "謝謝", "我們", "你們", "他們", "一個", "這個", "這些", "應該",
    ],
    characters: ["的", "了", "吗", "嗎", "呢", "吧", "啊", "呀", "我", "你", "您", "们", "們"],
  },
  ja: {
    sequences: [
      "でしょうか", "できますか", "ありますか", "いますか", "ですか", "ますか", "ください", "下さい", "できます", "あります", "います",
      "ました", "ません", "です", "ます", "どうやって", "どうすれば", "どうしたら", "どこで", "どこに", "どこ", "どう", "どの", "どれ",
      "なに", "なん", "何", "いつ", "だれ", "誰", "について", "には", "では", "とは", "から", "まで", "より", "など",
      "この", "その", "あの", "これ", "それ", "あれ", "ここ", "そこ", "わたし", "私", "ぼく", "僕", "したい", "たい", "ほしい", "欲しい",
      "こんにちは", "ありがとう", "すみません", "お願い",
    ],
    characters: ["の", "は", "が", "を", "に", "で", "へ"],
  },
};

/**
 * Words that ask for something about whatever is being talked about, not a subject of their own, by what they ask
 * for: a cost, how to pay, opening hours and days, the place, contacts, dates and deadlines, documents and forms, the
 * application and its office, reductions and exemptions, booking, online. A short follow-up made only of these and stop words ("e quanto costa?",
 * "e gli orari?", "posso farla online?", "and the price?") goes on with the earlier topic, and a verified answer is
 * given for it only when its question asks the earlier topic's subject and the same kind of thing (runs/assist.ts).
 * Lowercase; a form without accents is left out too. `other` asks about the topic without saying what. Numbers count
 * as such words, and so do verbs with an object pronoun ("chiederla", "pedirlo"; runs/assist.ts).
 */
export const ATTRIBUTE_WORDS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  cost: {
    it: ["costo", "costi", "costa", "costano", "costare", "prezzo", "prezzi", "tariffa", "tariffe", "importo", "importi", "spesa", "spese", "spende",
      "spendo", "spendere", "viene", "vengono", "euro", "gratis", "gratuito", "gratuita", "caro", "cara", "cari", "care"],
    en: ["cost", "costs", "price", "prices", "pricing", "fee", "fees", "charge", "charges", "much", "free", "expensive"],
    es: ["coste", "costo", "costes", "costos", "cuesta", "cuestan", "cuánto", "cuánta", "precio", "precios", "tarifa", "tarifas", "gratis", "gratuito",
      "caro", "cara"],
    fr: ["coût", "coûts", "coûte", "coûtent", "combien", "prix", "tarif", "tarifs", "gratuit", "gratuite", "cher", "chère"],
    de: ["kosten", "kostet", "viel", "preis", "preise", "gebühr", "gebühren", "kostenlos", "teuer"],
    pt: ["custo", "custos", "custa", "custam", "preço", "preços", "taxa", "taxas", "grátis", "gratuito", "caro", "cara"],
  },
  payment: {
    it: ["pagare", "paga", "pago", "paghi", "pagano", "pagamento", "pagamenti", "pagopa", "bollettino", "bonifico", "contanti", "bancomat", "banca",
      "banche", "posta", "poste", "tabaccheria", "tabaccherie"],
    en: ["pay", "paying", "paid", "payment", "payments", "bank", "banks", "post"],
    es: ["pagar", "pago", "pagas", "paga", "pagos", "banco", "bancos", "correos"],
    fr: ["payer", "paie", "paye", "paiement", "paiements", "banque", "banques", "poste"],
    de: ["zahlen", "zahle", "zahlt", "bezahlen", "bezahle", "bezahlt", "zahlung", "bank", "banken", "post"],
    pt: ["pagar", "pago", "paga", "pagamento", "pagamentos", "banco", "bancos", "correios"],
  },
  hours: {
    it: ["orari", "orario", "ora", "ore", "apertura", "aperto", "aperta", "aperti", "apre", "aprono", "chiuso", "chiusa", "chiusi", "chiusura", "chiude",
      "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica", "oggi", "domani", "mattina", "pomeriggio", "sera"],
    en: ["hours", "times", "time", "timetable", "opening", "open", "opens", "closed", "closes", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
      "today", "tomorrow", "morning", "afternoon", "evening"],
    es: ["horario", "horarios", "hora", "horas", "abre", "cierra", "apertura", "abierto", "abierta", "cerrado", "cerrada", "lunes", "martes", "miércoles", "jueves", "viernes",
      "sábado", "domingo", "hoy", "mañana"],
    fr: ["horaires", "horaire", "heure", "heures", "ouvre", "ouverture", "ouvert", "ouverte", "fermé", "fermée", "lundi", "mardi", "mercredi", "jeudi", "vendredi",
      "samedi", "dimanche", "aujourd", "demain"],
    de: ["öffnungszeiten", "uhr", "öffnet", "geöffnet", "geschlossen", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag", "sonntag", "heute", "morgen"],
    pt: ["horário", "horários", "hora", "horas", "abre", "aberto", "aberta", "fechado", "fechada", "segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo", "hoje", "amanhã"],
  },
  place: {
    it: ["indirizzo", "sede", "sedi", "sportello", "sportelli", "ufficio", "uffici", "trova", "trovano", "trovo", "luogo"],
    en: ["address", "location", "located", "office", "find", "where"],
    es: ["dirección", "oficina", "encuentra", "encuentro", "está"],
    fr: ["adresse", "bureau", "trouve", "situé", "située"],
    de: ["adresse", "anschrift", "amt", "finde", "befindet"],
    pt: ["endereço", "escritório", "fica", "encontra"],
  },
  contact: {
    it: ["telefono", "numero", "email", "mail", "pec", "contatti", "contatto", "contattare", "rivolgo", "rivolgermi", "rivolgersi", "rivolgere"],
    en: ["phone", "number", "email", "contact", "contacts", "call"],
    es: ["teléfono", "correo", "contacto"],
    fr: ["téléphone", "courriel", "contact"],
    de: ["telefon", "email", "kontakt"],
    pt: ["telefone", "contato", "contacto"],
  },
  dates: {
    it: ["scadenza", "scadenze", "scade", "scadono", "entro", "fino", "termine", "termini", "data", "date", "giorni", "giorno", "tempo", "tempi",
      "durata", "settimana", "settimane", "mese", "mesi", "mensile", "anno", "anni", "annuale"],
    en: ["deadline", "deadlines", "until", "date", "dates", "day", "days", "long", "week", "weeks", "month", "months", "monthly", "year", "years"],
    es: ["plazo", "plazos", "fecha", "fechas", "días", "tarda", "semana", "mes", "meses", "año", "años"],
    fr: ["délai", "délais", "avant", "date", "dates", "jours", "jour", "temps", "semaine", "mois", "an", "année"],
    de: ["frist", "fristen", "datum", "termin", "termine", "tage", "lange", "woche", "monat", "jahr"],
    pt: ["prazo", "prazos", "data", "datas", "dias", "demora", "semana", "mês", "meses", "ano", "anos"],
  },
  documents: {
    it: ["documenti", "documento", "moduli", "modulo", "modulistica", "requisiti", "allegati", "allegato", "serve", "servono", "occorre", "occorrono",
      "bisogna", "necessario", "necessari", "portare"],
    en: ["documents", "document", "forms", "form", "requirements", "need", "needed", "bring"],
    es: ["documentos", "documento", "formulario", "requisitos", "necesito", "necesita", "falta"],
    fr: ["documents", "document", "formulaire", "conditions", "faut", "besoin"],
    de: ["unterlagen", "dokumente", "formular", "formulare", "voraussetzungen", "brauche", "brauchen", "benötige"],
    pt: ["documentos", "documento", "formulário", "requisitos", "preciso", "precisa"],
  },
  application: {
    it: ["domanda", "domande", "richiesta", "richieste", "pratica", "procedura", "rinnovo", "rinnovare", "ritiro", "ritirare", "iscrizione",
      "iscrizioni", "iscrivere", "iscriversi", "iscrivo", "chiedere", "chiede", "chiedo", "richiedere", "richiede", "richiedo", "ottenere", "ottiene",
      "ottengo", "presentare", "presenta", "presento", "inviare", "invia", "invio"],
    en: ["application", "apply", "request", "renew", "renewal", "obtain", "submit", "send"],
    es: ["solicitud", "solicitar", "solicito", "pedir", "pido", "renovar", "renovación", "obtener", "obtengo", "presentar"],
    fr: ["demande", "demander", "renouveler", "renouvellement", "obtenir", "obtiens", "envoyer", "déposer"],
    de: ["antrag", "beantragen", "beantrage", "verlängern", "verlängerung", "bekomme", "erhalte", "einreichen"],
    pt: ["pedido", "pedir", "peço", "renovar", "renovação", "obter", "obtenho", "enviar"],
  },
  booking: {
    it: ["prenotare", "prenota", "prenoto", "prenotarsi", "prenotazione", "appuntamento"],
    en: ["book", "booking", "appointment"],
    es: ["reservar", "cita"],
    fr: ["rendez"],
    de: ["termin"],
    pt: ["agendamento"],
  },
  reductions: {
    it: ["agevolazioni", "agevolazione", "riduzioni", "riduzione", "esenzioni", "esenzione", "sconto", "sconti", "agevolata", "agevolate", "ridotta", "ridotte"],
    en: ["reductions", "reduction", "discount", "discounts", "exemption", "exemptions", "concession", "concessions", "reduced"],
    es: ["descuento", "descuentos", "reducción", "reducciones", "exención", "exenciones", "bonificación", "bonificaciones"],
    fr: ["réduction", "réductions", "exonération", "exonérations", "remise", "remises"],
    de: ["ermäßigung", "ermäßigungen", "befreiung", "rabatt"],
    pt: ["desconto", "descontos", "redução", "reduções", "isenção", "isenções"],
  },
  online: { it: ["online"], en: ["online"], es: ["online", "línea"], fr: ["online", "ligne"], de: ["online"], pt: ["online"] },
  other: {
    it: ["farla", "farlo", "farle", "farli", "farne", "fare", "faccio", "fa", "fanno", "funziona", "funzionano", "vale", "valgono", "vuole", "vogliono",
      "anche", "invece", "solo", "info", "informazioni", "ok", "grazie", "allora", "primo", "prima", "primi", "prime", "secondo", "seconda", "ultimo",
      "ultima", "ultimi", "ultime", "prossimo", "prossima", "prossimi", "prossime", "precedente", "precedenti"],
    en: ["about", "get", "it", "info", "information", "also", "instead", "only", "ok", "thanks", "then", "works", "work", "first", "second", "last",
      "next", "previous", "latest", "earliest", "final"],
    es: ["funciona", "hacer", "hago", "información", "también", "solo", "gracias", "entonces", "primero", "primera", "primer", "segundo", "segunda",
      "último", "última", "últimos", "últimas", "próximo", "próxima", "anterior"],
    fr: ["ça", "ca", "fonctionne", "faire", "fais", "aussi", "seulement", "merci", "alors", "vaut", "valable", "premier", "première", "deuxième",
      "dernier", "dernière", "derniers", "prochain", "prochaine", "précédent"],
    de: ["auch", "funktioniert", "machen", "mache", "nur", "danke", "dann", "geht", "gilt", "gelten", "erste", "ersten", "erster", "zweite",
      "letzte", "letzten", "letzter", "nächste", "nächsten", "vorige"],
    pt: ["funciona", "fazer", "faço", "também", "só", "obrigado", "então", "primeiro", "primeira", "segundo", "segunda", "último", "última",
      "próximo", "próxima", "anterior"],
  },
};

/**
 * Question words that ask for an attribute of what is being talked about: "dove?" a place, "quando?" a date or the
 * hours. The search drops them as stop words; a follow-up made of them asks about the earlier topic (runs/assist.ts).
 */
export const QUESTION_WORD_KINDS: Readonly<Record<string, readonly string[]>> = {
  dove: ["place"], where: ["place"], donde: ["place"], ou: ["place"], wo: ["place"], onde: ["place"],
  adonde: ["place"], aonde: ["place"], wohin: ["place"],
  quando: ["dates", "hours"], when: ["dates", "hours"], cuando: ["dates", "hours"], quand: ["dates", "hours"], wann: ["dates", "hours"],
};

/**
 * Articles and prepositions that open a noun phrase: the word after one, in a phrase without words of
 * ATTRIBUTE_WORDS, names a thing ("la TARI", "il passaporto", "das Schulgeld", "for a dropped kerb"). In a follow-up
 * that asks for something, the other words that name no thing ("Dove devo andare?", "Wie viel zahlt man im Jahr?",
 * "the last day") only say more about what it asks of the earlier topic (runs/assist.ts). Lowercase, without accents.
 */
export const PHRASE_OPENERS: readonly string[] = [
  "lo", "la", "le", "gli", "l", "un", "uno", "una", "del", "dello", "della", "dei", "degli", "delle", "dell", "al", "allo", "alla",
  "ai", "agli", "alle", "all", "dal", "dallo", "dalla", "dai", "dagli", "dalle", "dall", "nel", "nello", "nella", "nei", "negli", "nelle", "nell",
  "sul", "sullo", "sulla", "sui", "sugli", "sulle", "sull", "per", "di", "da", "con", "su", "tra", "fra", "in",
  "the", "a", "an", "for", "of", "about", "with", "at", "on", "in",
  "el", "los", "las", "unos", "unas", "del", "para", "por", "de", "con", "sobre", "en",
  "les", "une", "des", "du", "au", "aux", "pour", "avec", "sur", "dans", "chez",
  "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "eines", "im", "zum", "zur", "vom", "beim", "ins",
  "fur", "mit", "von", "uber", "bei", "zu",
  // Possessive and demonstrative determiners, and contractions ("il mio passaporto", "my passport", "mein Reisepass",
  // "este certificado", "cette carte", "col bollettino", "fürs Auto").
  "mio", "mia", "miei", "mie", "tuo", "tua", "tuoi", "tue", "suo", "sua", "suoi", "sue", "nostro", "nostra", "nostri", "nostre",
  "vostro", "vostra", "vostri", "vostre", "questo", "questa", "questi", "queste", "quel", "quello", "quella", "quei", "quegli",
  "quelle", "col", "coi", "d",
  "my", "your", "his", "her", "its", "our", "their", "this", "that", "these", "those", "to", "by", "from",
  "mein", "meine", "meinen", "meinem", "meiner", "meines", "dein", "deine", "deinen", "deinem", "deiner", "seine", "seinen",
  "seinem", "seiner", "ihre", "ihren", "ihrem", "ihrer", "unser", "unsere", "unseren", "unserem", "unserer", "eure", "euren",
  "dieser", "diese", "dieses", "diesen", "diesem", "furs", "aufs", "ums",
  "nuestro", "nuestra", "nuestros", "nuestras", "vuestro", "vuestra", "este", "esta", "estos", "estas", "ese", "esa", "esos",
  "esas", "aquel", "aquella", "sin", "hasta", "desde",
  "cet", "cette", "ces", "notre", "votre", "leurs",
  "os", "um", "uma", "dos", "das", "na", "nos", "nas", "ao", "aos", "pelo", "pela", "com", "em",
];

/**
 * Words that open a condition on the earlier request: comitative and privative prepositions. What is named after them
 * never names another service ("¿Y sin cita previa?", "And with no appointment?", "Et avec un ISEE bas ?").
 */
export const CONDITION_PREPOSITIONS: readonly string[] = ["con", "with", "mit", "avec", "com", "senza", "without", "sin", "sans", "ohne", "sem"];

/**
 * Privative nouns with their preposition, by language, that open a condition like "sin" ("¿Y a falta de tarjeta
 * sanitaria?"): those that are also a kind word ("¿Qué hace falta?"), so they would not count as the follow-up's own words.
 */
export const PRIVATIVE_PHRASES: Readonly<Record<string, readonly string[]>> = {
  es: ["falta de"],
};

/**
 * Relative "who" pronouns, by language: after a preposition they open a qualifier ("per chi ha l'ISEE basso", "for those
 * who work") or after a word they describe ("the office who handles"), after "and" only with a negation after them ("e chi
 * non ha la carta"); French "qui" is not Italian "qui" (here).
 */
export const QUALIFIER_PRONOUNS: Readonly<Record<string, readonly string[]>> = {
  it: ["chi"],
  en: ["who", "whom"],
  de: ["wer"],
  es: ["quien", "quienes"],
  fr: ["qui"],
  pt: ["quem"],
};

/**
 * Negations and privative words, by language, without accents: after a "who" they make it a condition ("E chi non ha la
 * carta d'identità?", "Et celui qui n'a pas…", "And anyone who lacks…"), not a question ("E chi può chiederla?").
 */
export const NEGATIONS: Readonly<Record<string, readonly string[]>> = {
  it: ["non", "senza", "mai"],
  en: ["not", "no", "never", "don", "doesn", "didn", "haven", "hasn", "without", "lack", "lacks", "lacking"],
  de: ["nicht", "kein", "keine", "keinen", "keinem", "keiner", "ohne", "nie"],
  es: ["no", "sin", "nunca"],
  fr: ["ne", "n", "pas", "sans", "jamais"],
  pt: ["nao", "sem", "nunca"],
};

/**
 * Words of the by-language tables above and below that are common words in another language: Italian "qui" (here),
 * Italian "si" and Spanish "se" (pronouns). A question of no detected language (English, a short one) uses the others.
 * Not the French "ne", an Italian pronoun: it counts only after a "who", and "chi ne…" is always read as Italian.
 */
export const AMBIGUOUS_ACROSS_LANGUAGES: readonly string[] = ["qui", "si", "se"];

/** Conditional conjunctions, by language ("E se non ho lo SPID?", "¿Y si no tengo cita previa?"): "si" is a pronoun in Italian, "se" in Spanish. */
export const CONDITIONAL_CONJUNCTIONS: Readonly<Record<string, readonly string[]>> = {
  it: ["se"],
  en: ["if"],
  de: ["wenn", "falls"],
  es: ["si"],
  fr: ["si"],
  pt: ["se"],
};

/** Of those, the ones that open a phrase also in a question of no language detected ("Si paga il bollo?"). */
export const UNDETECTED_OPENERS: readonly string[] = ["il"];

/** Openers that are other words in other languages ("I", "il", "am", "do", "no", "son", "ma"): openers only in a question of their language. */
export const LANGUAGE_OPENERS: Readonly<Record<string, readonly string[]>> = {
  it: ["il", "i"],
  de: ["am", "ans", "sein", "ihr", "euer"],
  es: ["mi", "mis", "tu", "tus", "su", "sus"],
  fr: ["mon", "ma", "mes", "ton", "ta", "tes", "son", "sa", "ses", "nos", "vos", "leur", "ce"],
  pt: ["o", "do", "no", "as"],
};

/**
 * Interrogative determiners: after one and its noun, an article form is an object pronoun ("Fino a che età li
 * prendono?", "¿Hasta qué edad los aceptan?"); after any other word, an article ("E se smarrisco la tessera?").
 */
export const INTERROGATIVE_DETERMINERS: readonly string[] = [
  "che", "quale", "quali", "quanti", "quante", "what", "which", "welche", "welcher", "welches", "welchen", "welchem",
  "que", "cual", "cuales", "cuantos", "cuantas", "quel", "quelle", "quels", "quelles", "qual", "quais", "quantos", "quantas",
];

/**
 * Of those, the forms that are also object pronouns before a verb ("E dove lo ritiro?", "je la récupère", "puis-je
 * l'inscrire"): a pronoun right after a subject pronoun or a question word (BEFORE_PRONOUN). Lowercase, without accents.
 */
export const PRONOUN_ARTICLES: readonly string[] = ["lo", "la", "le", "l", "gli", "los", "las", "les", "o", "a", "os", "as"];

/** Subject pronouns and question words after which PRONOUN_ARTICLES are pronouns. Lowercase, without accents. */
export const BEFORE_PRONOUN: readonly string[] = [
  "io", "tu", "lui", "lei", "noi", "voi", "loro", "yo", "el", "ella", "usted", "nosotros", "ellos", "ellas", "ustedes", "je", "j", "il", "elle",
  "on", "nous", "vous", "ils", "elles", "eu", "ele", "ela", "voce", "eles", "elas", "non", "no", "ne", "nao",
  ...Object.keys(QUESTION_WORD_KINDS), "come", "como", "comment", "chi", "quien", "qui", "perche", "porque", "pourquoi",
];

/**
 * Words that say what kind of body something is, not which one ("servizio", "comunale"): never enough on their own to
 * tell that a page or a verified answer is about the earlier service (runs/assist.ts). Lowercase, without accents.
 */
export const GENERIC_SUBJECT_WORDS: readonly string[] = [
  "comune", "comuni", "comunale", "comunali", "servizio", "servizi", "municipale", "municipio", "cittadino", "cittadini", "pubblico", "pubblica",
  "pubblici", "pubbliche", "settore", "area", "service", "services", "city", "council", "municipal", "public", "town", "servicio", "servicios",
  "ayuntamiento", "publico", "mairie", "commune", "communal", "communale", "publique", "gemeinde", "stadt", "dienst", "dienste", "servico",
  "servicos", "camara", "citizen", "citizens", "ciudadano", "ciudadanos", "citoyen", "citoyens", "burger", "cidadao", "cidadaos",
];

/**
 * Words that say who something is for (pensioners, students, residents, families): a follow-up that names only these
 * ("e per i pensionati?", "and for students?") asks the earlier question for them, never a new topic (runs/assist.ts).
 * Lowercase, without accents; plurals and singulars are matched as such.
 */
export const GROUP_WORDS: readonly string[] = [
  "pensionati", "pensionato", "pensionata", "pensionate", "anziani", "anziano", "anziana", "anziane", "studenti", "studente", "studentessa",
  "studentesse", "stranieri", "straniero", "straniera", "straniere", "residenti", "residente", "disabili", "disabile", "invalidi", "invalido",
  "famiglie", "famiglia", "figli", "figlio", "figlia", "figlie", "bambini", "bambino", "bambina", "bambine", "minori", "minore", "minorenni",
  "giovani", "giovane", "ragazzi", "ragazzo", "ragazza", "ragazze", "lavoratori", "lavoratore", "disoccupati", "disoccupato", "genitori",
  "genitore", "neonati", "nonni", "over", "numerose", "numerosa", "numerosi", "monoparentali", "monogenitoriali",
  "pensioners", "pensioner", "seniors", "senior", "elderly", "retirees", "retired", "students", "student", "foreigners", "foreigner", "foreign",
  "residents", "resident", "nonresidents", "disabled", "families", "family", "children", "child", "kids", "minors", "minor", "young", "youth",
  "workers", "unemployed", "parents", "parent",
  "jubilados", "jubilado", "pensionistas", "pensionista", "mayores", "ancianos", "estudiantes", "estudiante", "extranjeros", "extranjero",
  "residentes", "discapacitados", "familias", "familia", "hijos", "hijo", "ninos", "nino", "menores", "jovenes", "trabajadores",
  "desempleados", "padres",
  "retraites", "retraite", "etudiants", "etudiant", "etrangers", "etranger", "handicapes", "familles", "enfants",
  "enfant", "mineurs", "jeunes", "travailleurs", "chomeurs",
  "rentner", "rentnerin", "senioren", "studenten", "studierende", "auslander", "auslandische", "auslandischen", "auslandischer", "einwohner", "bewohner", "behinderte", "familien", "familie",
  "kinder", "minderjahrige", "jugendliche", "arbeitnehmer", "arbeitslose", "eltern",
  "aposentados", "aposentado", "idosos", "estudantes", "estrangeiros", "deficientes", "filhos", "criancas", "jovens",
  "trabalhadores", "desempregados",
];

/**
 * The keyword search's own, shorter list (questions only; documents keep every word). Its filter
 * "more than a third of the question's words" is tuned to it: without more fillers one word passes
 * it more easily, so "che tempo fa domani?" found pages on the "temporaneo" use of sports halls. The
 * lists above only judge passages already found.
 */
export const SEARCH_STOP_WORDS: readonly string[] = (
  "a an and are as at be but by can could did do does for from had has have how i if in into is it its me my " +
  "no not of on or our please should so that the their them then there these they this to us was we were what " +
  "when where which who why will with would you your " +
  // Question words, modal verbs and articles: they carry no topic, and as query terms they make a
  // focused question ("Come posso cambiare la password?") look like a weak match.
  "il lo la le gli i un una uno di da del della dei delle e è che per con su come cosa sono non " +
  "al allo alla ai agli alle dal dalla dai nel nella nei nelle sul sulla ci mi ti si vi ne ho hai ha " +
  "posso puoi può possiamo potete possono devo devi deve dobbiamo vorrei voglio quale quali quando dove chi " +
  "quanto quanta quanti quante perché qual sei siamo c l " +
  "der die das und ist ein eine zu den mit wie was ich kann kannst können möchte welche welcher welches " +
  "wann wo wer im am von für " +
  "el los las de y en que un una por para como es del al lo mi se puedo puede puedes podemos quiero " +
  "cuál cuáles cuándo dónde quién qué hay " +
  "le les des du et est une pour dans comment je nous vous puis peux peut pouvons veux voudrais " +
  "quel quelle quels quelles quand où qui au aux " +
  "do da dos das no na nos nas em um uma os as ao pode quero qual quais onde quem"
).split(" ");
/** The keyword search's CJK stop list: character pairs (and single characters) left out of the query. */
export const SEARCH_CJK_STOP: readonly string[] = ["的", "了", "吗", "呢", "是", "我", "你", "怎么", "如何", "什么", "可以", "一个", "请问"];
