/**
 * Whether an answer opens by saying that its sources lack what was asked («Le fonti non descrivono come fare
 * domanda», «I couldn't find the opening hours»), although it may cite passages beside that: the page about the
 * service, without the part asked for. Read only in the answer's lead, its first sentence (two when the first is a
 * short «Mi dispiace.»), after a heading: an answer that gives what was asked and adds that one detail is missing is
 * an answer. Phrases of Italian, English, German, Spanish, French, Portuguese, Chinese and Japanese; in other
 * languages nothing is recognised, so the answer is judged as before (never counted by a guess).
 */

/** Phrases that say the sources lack it, lowercase; Latin words between the start of a word and its end. */
const PHRASES: readonly RegExp[] = [
  // Italian
  /\bnon (?:ho|abbiamo) (?:trovato|individuato|reperito|informazion|indicazion|dettagli|notizi|dati\b)/u,
  /\bnon (?:trovo|riesco a (?:trovare|individuare)|dispongo d|sono in grado di (?:rispondere|indicar|dir|fornir|trovar))/u,
  /\bnon (?:lo )?so\b(?! se\b)/u,
  /\b(?:fonti|informazioni|pagine|pagina|sito)\b(?: [\p{L}'’]+){0,5}? non (?:\p{L}+ )?(?:indica|riporta|descriv|specifica|contien|conteng|dic|menziona|parla|spiega|fornisc|precisa|cita|chiarisc|tratta)/u,
  /\b(?:nelle|nei|nel|sul|sulla|sulle|dalle|dalla|dal|tra le|fra le) (?:fonti|informazioni|pagine|pagina|sito)\b(?: [\p{L}'’]+){0,4}? non (?:compa\p{L}*|figura|risulta|(?:è|sono|viene|vengono) (?:indicat|riportat|specificat|descritt|menzionat|present|chiarit|spiegat|precisat)\p{L}*)/u,
  /\bnon (?:è|sono|viene|vengono) (?:present|indicat|riportat|specificat|descritt|menzionat|chiarit|spiegat|precisat)\p{L}* (?:nelle|nei|nel|negli|sul|sulla|sulle|tra le|fra le|dalle|dalla) (?:fonti|informazion|pagin|sito|material)/u,
  /\bnon (?:c'è|c’è|ci sono|esist\p{L}*|risulta(?:no)?) (?:alcun\p{L}* |nessun\p{L}* )?(?:informazion|indicazion|dettagl|riferiment|notizi|dati\b)/u,
  /\bnessun\p{L}* (?:informazion|indicazion|dettagl|riferiment)/u,
  // English
  /\bi (?:could ?n[o'’]t|can ?n[o'’]t|cannot|did ?n[o'’]t|was ?n[o'’]t able to|was not able to|am unable to|['’]m unable to|was unable to) (?:find|locate)\b/u,
  /\bi (?:do ?n[o'’]t|do not) (?:have (?:any |the |specific |enough )?(?:information|details|data|specifics)|know)\b/u,
  /\bi (?:have|found) no (?:information|details|data|mention)\b/u,
  /\b(?:sources?|information|pages?|site|website|materials?|knowledge base)\b(?: [\p{L}'’]+){0,5}? (?:do(?:es)?|did) ?(?:n[o'’]t|not) (?:say|mention|describe|contain|specify|state|explain|cover|provide|give|indicate)\b/u,
  /\bthere (?:is|are) (?:no|not any|n[o'’]t any) (?:specific |detailed )?(?:information|details|mention|data)\b/u,
  /\bno (?:specific |detailed )?(?:information|details|mention) (?:about|on|of|regarding|is|was|in)\b/u,
  /\b(?:not|is ?n[o'’]t) (?:in|covered (?:in|by)|mentioned (?:in|on)|included in|found in|described in) (?:the|my|these|your) (?:sources?|documents?|information|pages?|site|website|materials?)\b/u,
  // German
  /\bich (?:habe|finde|fand)\b[^.!?]{0,30}?\b(?:keine (?:informationen|angaben|hinweise|details)|nichts)\b/u,
  /\bich konnte\b[^.!?]{0,30}?\b(?:keine|nichts|nicht)\b[^.!?]{0,30}?\bfinden\b/u,
  /\bich weiß (?:es |das )?nicht\b/u,
  /\b(?:quellen|informationen|seiten?|website)\b[^.!?]{0,40}?\b(?:enthalten|enthält|nennen|nennt|beschreiben|beschreibt|erwähnen|erwähnt|geben|gibt|sagen|sagt) (?:dazu |hierzu |darüber )?(?:keine|nichts)\b/u,
  /\bkeine (?:informationen|angaben|hinweise) (?:zu|über|dazu|darüber|hierzu|finden)\b/u,
  // Spanish
  /\bno (?:he|hemos) (?:encontrado|podido encontrar|localizado)\b/u,
  /\bno (?:tengo|dispongo de|cuento con|encuentro) (?:\p{L}+ )?(?:información|datos|detalles|indicaciones)/u,
  /\bno (?:lo )?sé(?!\p{L})/u,
  /\b(?:fuentes|información|páginas?|sitio)(?!\p{L})[^.!?]{0,40}?\bno (?:\p{L}+ )?(?:indica|menciona|describe|contiene|especifica|dice|explica|recoge|detalla)/u,
  /\bno (?:hay|existe|aparece|figura|consta) (?:ninguna |ningún |más )?(?:información|datos|detalles|indicaciones|referencias|mención)/u,
  // French
  /\bje n['’]ai (?:pas (?:trouvé|pu trouver|d['’]information)|rien trouvé|trouvé aucune|aucune (?:information|précision|indication))/u,
  /\bje ne (?:trouve|dispose|sais) (?:pas|aucune|rien)\b/u,
  /\bje ne peux pas (?:trouver|répondre)\b/u,
  /\b(?:sources?|informations?|pages?|site)\b[^.!?]{0,40}?\bne (?:\p{L}+ )?(?:mentionne|précise|indique|décri|contien|dise|disent|donne|parle|explique|fourni)/u,
  /\b(?:il n['’]y a (?:pas d['’]|aucune )|aucune )(?:information|précision|indication|mention|détail)/u,
  // Portuguese
  /\bnão (?:encontrei|consegui encontrar|localizei|disponho de|sei)(?!\p{L})/u,
  /\bnão tenho (?:\p{L}+ )?(?:informaç|dados|detalhes|indicaç)/u,
  /\b(?:fontes|informações|páginas|site)(?!\p{L})[^.!?]{0,40}?\bnão (?:\p{L}+ )?(?:indica|menciona|descreve|contém|contêm|especifica|diz|explica|informa)/u,
  /\bnão (?:há|existe|existem|consta|constam) (?:nenhuma |nenhum )?(?:informaç|dados|detalhes|indicaç|referênc|menção)/u,
  // Chinese
  /(?:没有|未|没)(?:能)?(?:找到|查到)|找不到|(?:资料|来源|文档|信息|页面|网站)(?:中|里|上)?(?:没有|并未|未)(?:提到|提及|说明|包含|列出|介绍|写明|给出)|没有(?:相关|具体)?(?:的)?(?:信息|资料|说明)|我不(?:知道|清楚)/u,
  // Japanese
  /見つかりませんでした|見つけられませんでした|(?:記載|情報|説明)(?:は|が)(?:ありません|ございません|見当たりません)|わかりません|分かりません/u,
];

/** A heading or a bold title on a line of its own, before the answer. */
const TITLE_LINE = /^(?:#{1,6}\s.*|\*\*[^*]+\*\*:?|__[^_]+__:?)$/u;

/** Markdown emphasis, which says nothing of what the words say. */
const plain = (sentence: string) => sentence.replace(/[*_`]+/g, "").replace(/\s+/g, " ").trim();

/** A citation marker such as [1] or [2, 3]. */
const MARKER = /\[\d+(?:\s*[,–-]\s*\d+)*\]/g;

/**
 * An answer's lead: its first sentence after a title line, with the next one when the first is only a greeting or an
 * apology of up to three words without a number or a citation («Mi dispiace.»), never after a short answer («Costa 16
 * euro [1].»). A colon ends a sentence too, so an introduction to a list («Ecco cosa ho trovato nelle fonti
 * disponibili:») is read without the passages that follow it.
 */
export function answerLead(text: string): string {
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  while (lines.length > 1 && TITLE_LINE.test(lines[0]!)) lines.shift();
  const sentences = lines.flatMap((l) => l.split(/(?<=[.!?:])\s+|(?<=[。！？：])/u)).map((x) => x.trim()).filter((x) => plain(x));
  const [first = "", second] = sentences;
  // Chinese and Japanese have no spaces to count words by: their first sentence is read alone.
  const short = !/[\d\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(first) && plain(first).split(" ").length <= 3;
  return plain((short && second ? `${first} ${second}` : first).replace(MARKER, ""));
}

/** True when the answer's lead says that its sources lack what was asked (see the file's comment). */
export function saysSourcesLack(text: string): boolean {
  const lead = answerLead(text).toLowerCase();
  return !!lead && PHRASES.some((p) => p.test(lead));
}
