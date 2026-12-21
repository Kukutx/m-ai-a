/**
 * The public page /security: how to report a vulnerability in this service, what to include, what the reporter can
 * expect, which versions get security fixes and where each release's SBOM is. Its contact is the vendor settings'
 * security contact (lib/vendor.ts), the same as security.txt names (lib/securityTxt.ts); without one the page says so
 * and names the project's own channel. In Italian and English; the installation's look (the console theme).
 */
import { createHash } from "node:crypto";
import { DEFAULT_THEME } from "./consoleTheme.js";
import { contactUri } from "./securityTxt.js";

/** The open-source project: its private vulnerability reports and its releases, each with its SBOM (release.yml). */
export const PROJECT_URL = "https://github.com/Kukutx/m-ai-a";
export const PROJECT_REPORT_URL = `${PROJECT_URL}/security/advisories/new`;
export const releaseUrl = (version: string): string => `${PROJECT_URL}/releases/tag/v${encodeURIComponent(version)}`;
/** The national coordinator of vulnerability disclosure in Italy (ACN's policy, 2026), and its reporting portal. */
export const CSIRT_POLICY_URL = "https://www.acn.gov.it/portale/csirt-italia/cvd";
export const CSIRT_REPORT_URL = "https://segnalazioni.acn.gov.it";

export const PAGE_LANGUAGES = ["it", "en"] as const;
export type PageLanguage = (typeof PAGE_LANGUAGES)[number];
const isPageLanguage = (code: string): code is PageLanguage => (PAGE_LANGUAGES as readonly string[]).includes(code);

/**
 * The page's language: `?lang=` when it is one of the page's, else the first of the browser's (Accept-Language, by
 * weight) the page has, else the installation's language when the page has it, else English.
 */
export function pageLanguage(requested: string | undefined, acceptLanguage: string | undefined, installation: string): PageLanguage {
  if (requested && isPageLanguage(requested)) return requested;
  const ranked = (acceptLanguage ?? "")
    .split(",")
    .map((part, i) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = Number(params.find((p) => p.trim().startsWith("q="))?.trim().slice(2) ?? 1);
      return { code: tag.trim().toLowerCase().split("-")[0] ?? "", q: Number.isFinite(q) ? q : 0, i };
    })
    .filter((x) => x.code && x.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  const found = ranked.find((r) => isPageLanguage(r.code));
  if (found) return found.code as PageLanguage;
  return isPageLanguage(installation) ? installation : "en";
}

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

const link = (href: string, text: string, attrs = ""): string => `<a href="${escapeHtml(href)}"${attrs}>${escapeHtml(text)}</a>`;

export interface SecurityPageInput {
  language: PageLanguage;
  /** The vendor settings' security contact; null = not set. */
  contact: string | null;
  /** Who runs the installation (vendor legal name); null = not set. */
  operator: string | null;
  /** Months each version receives security updates (vendor settings); null = not stated. */
  supportMonths: number | null;
  /** The version this server runs. */
  version: string;
  /** The console theme's name (data-console-theme), and whether the console's stylesheets are served (SERVE_CONSOLE). */
  theme: string;
  stylesheets: boolean;
}

interface Words {
  title: string;
  languageNav: string;
  intro: string;
  runBy: (operator: string) => string;
  whereTitle: string;
  writeTo: string;
  noContact: string;
  projectToo: string;
  csirt: string;
  csirtPolicy: string;
  includeTitle: string;
  include: string[];
  expectTitle: string;
  expect: string[];
  rulesTitle: string;
  rules: string[];
  safeHarbour: string;
  versionsTitle: string;
  versions: (months: number | null) => string;
  sbomTitle: string;
  sbom: string;
  thisRelease: (version: string) => string;
  allReleases: string;
}

/**
 * The page's texts. The times are targets from ACN's national disclosure policy (a workaround in 7 calendar days and a
 * fix in 90 from validation, longer for a case of high complexity, earlier publication when the flaw is exploited). No
 * promise about legal action: the policy gives no safe harbour, and an operator (a public body, say) may have a duty to
 * report crimes, so the page promises only how a report is handled.
 */
const WORDS: Record<PageLanguage, Words> = {
  it: {
    title: "Segnalare una vulnerabilità",
    languageNav: "Lingua",
    intro: "Se pensi di aver trovato una vulnerabilità di sicurezza in questo servizio, segnalacela in modo riservato. Le segnalazioni ci aiutano a proteggere chi lo usa.",
    runBy: (o) => `Il servizio è gestito da ${o}.`,
    whereTitle: "A chi scrivere",
    writeTo: "Scrivi a",
    noContact: "Il gestore di questo servizio non ha ancora indicato un contatto per la sicurezza.",
    projectToo: "Se la vulnerabilità riguarda il software open source su cui il servizio si basa, puoi segnalarla in modo riservato anche al progetto:",
    csirt: "Per una vulnerabilità non ancora nota pubblicamente puoi rivolgerti anche al CSIRT Italia, che ne coordina la divulgazione, tramite il portale",
    csirtPolicy: "La politica nazionale di divulgazione coordinata delle vulnerabilità (ACN)",
    includeTitle: "Cosa indicare",
    include: [
      "l'indirizzo o la parte del servizio interessata;",
      "che cosa permette di fare la vulnerabilità e con quali conseguenze;",
      "i passi per riprodurla, con una prova se ne hai una;",
      "come ricontattarti.",
    ],
    expectTitle: "Cosa aspettarti",
    expect: [
      "una conferma di ricezione, di norma entro 5 giorni lavorativi;",
      "la nostra valutazione e, se la vulnerabilità è confermata, l'obiettivo di una misura che ne riduca il rischio entro 7 giorni solari e di una correzione entro 90 giorni solari dalla conferma, come indica la politica nazionale; un caso di elevata complessità, o con rischi specifici per gli utenti, può richiedere più tempo e te ne spiegheremo il motivo;",
      "aggiornamenti sull'avanzamento e un avviso quando la correzione è disponibile;",
      "la divulgazione coordinata: i dettagli diventano pubblici dopo la correzione, in una data concordata con te (e con il CSIRT Italia, se coinvolto); se la vulnerabilità è già sfruttata, possiamo pubblicare prima un avviso perché gli utenti si proteggano; se lo desideri, ti citiamo nelle note di rilascio.",
    ],
    rulesTitle: "Ricerca in buona fede",
    rules: [
      "la ricerca non deve costituire reato, ad esempio un accesso abusivo a un sistema informatico: questa pagina non autorizza ad accedere a sistemi o dati altrui;",
      "non accedere a dati di altre persone, non copiarli, non modificarli e non cancellarli; se li incontri, fermati e segnalacelo;",
      "non interrompere il servizio e non usare ingegneria sociale, spam o attacchi fisici;",
      "non rendere pubblici i dettagli prima della correzione o della data concordata.",
    ],
    safeHarbour:
      "Se segnali in buona fede e rispetti queste regole, consideriamo la tua segnalazione un aiuto e la trattiamo in modo riservato. Queste regole non rendono lecito ciò che la legge vieta e non limitano gli obblighi di legge del gestore e delle autorità.",
    versionsTitle: "Versioni supportate",
    versions: (m) =>
      m
        ? `Ogni versione riceve aggiornamenti di sicurezza per ${m} ${m === 1 ? "mese" : "mesi"} dal rilascio. Le correzioni escono come nuove versioni del software.`
        : "Gli aggiornamenti di sicurezza escono come nuove versioni del software: è supportata l'ultima versione.",
    sbomTitle: "Componenti del software (SBOM)",
    sbom: "Ogni versione del software ha l'elenco dei suoi componenti in formato CycloneDX, per l'immagine e per le dipendenze del codice, allegato alla sua release.",
    thisRelease: (v) => `La versione ${v}, in uso qui`,
    allReleases: "Tutte le versioni",
  },
  en: {
    title: "Report a vulnerability",
    languageNav: "Language",
    intro: "If you think you have found a security vulnerability in this service, please report it to us privately. Reports help us protect the people who use it.",
    runBy: (o) => `This service is run by ${o}.`,
    whereTitle: "Where to write",
    writeTo: "Write to",
    noContact: "The operator of this service has not named a security contact yet.",
    projectToo: "If the vulnerability is in the open-source software the service is built on, you can also report it privately to the project:",
    csirt: "For a vulnerability that is not yet publicly known you can also turn to CSIRT Italia, which coordinates its disclosure, through the portal",
    csirtPolicy: "The national coordinated vulnerability disclosure policy (ACN, in Italian)",
    includeTitle: "What to include",
    include: [
      "the address or the part of the service concerned;",
      "what the vulnerability allows and with what consequences;",
      "the steps to reproduce it, with a proof if you have one;",
      "how to reach you.",
    ],
    expectTitle: "What to expect",
    expect: [
      "an acknowledgement, normally within 5 working days;",
      "our assessment and, if the vulnerability is confirmed, the aim of a measure that reduces its risk within 7 calendar days and a fix within 90 calendar days of confirming it, as the national policy sets out; a case of high complexity, or with specific risks for users, may need longer, and we will tell you why;",
      "news on our progress, and a notice when the fix is available;",
      "coordinated disclosure: the details become public after the fix, on a date agreed with you (and with CSIRT Italia, when it is involved); if the vulnerability is already exploited, we may publish a notice sooner so that users can protect themselves; if you wish, we credit you in the release notes.",
    ],
    rulesTitle: "Research in good faith",
    rules: [
      "research must not be a crime, such as unauthorised access to a computer system: this page does not permit access to other people's systems or data;",
      "do not access, copy, change or delete other people's data; if you come across it, stop and tell us;",
      "do not disrupt the service, and use no social engineering, spam or physical attacks;",
      "do not publish details before the fix or the agreed date.",
    ],
    safeHarbour:
      "If you report in good faith and follow these rules, we treat your report as help and handle it in confidence. These rules do not make lawful what the law forbids, and do not limit the legal duties of the operator or of the authorities.",
    versionsTitle: "Supported versions",
    versions: (m) =>
      m
        ? `Each version receives security updates for ${m} ${m === 1 ? "month" : "months"} after its release. Fixes come as new versions of the software.`
        : "Security updates come as new versions of the software: the latest version is supported.",
    sbomTitle: "Software components (SBOM)",
    sbom: "Each version of the software has the list of its components in CycloneDX format, for the image and for the code's dependencies, attached to its release.",
    thisRelease: (v) => `Version ${v}, in use here`,
    allReleases: "All versions",
  },
};

const LANGUAGE_NAMES: Record<PageLanguage, string> = { it: "Italiano", en: "English" };

/**
 * The page's own styles: the console theme's variables (themes.css, when served) with plain fallbacks, readable at
 * 200% zoom and 320 px wide, a visible focus ring; light or dark as the system is where the theme has both.
 */
const STYLE = `
body{margin:0;background:var(--bg,#f3f6f6);color:var(--fg,#2b3f42);font:1rem/1.6 var(--font-text,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif)}
main{max-width:44rem;margin:0 auto;padding:2rem 1.25rem 3rem}
.card{background:var(--panel,#fff);border:1px solid var(--border,#dde8e8);border-radius:var(--radius-base,.625rem);padding:1.5rem 1.5rem .75rem}
h1,h2{font-family:var(--font-heading,inherit);color:var(--ink,#12302f);line-height:1.25}
h1{font-size:1.75rem;margin:0 0 1rem}
h2{font-size:1.2rem;margin:1.75rem 0 .5rem}
a{color:var(--accent,#0b7a81);text-decoration:underline;text-underline-offset:.15em}
a:focus-visible{outline:2px solid var(--ring,#0b7a81);outline-offset:2px;border-radius:2px}
nav{display:flex;justify-content:flex-end;gap:1rem;margin-bottom:1rem}
nav a[aria-current]{font-weight:600;text-decoration:none;color:var(--fg,#2b3f42)}
ul{padding-left:1.25rem}
li{margin:.25rem 0}
.contact{font-size:1.1rem;font-weight:600;overflow-wrap:anywhere}
`;

/** The page's own styles as a CSP source: their hash, so that no other inline style applies. */
export const STYLE_SOURCE = `'sha256-${createHash("sha256").update(STYLE).digest("base64")}'`;

/** The page's HTML. Every value from settings is escaped; the contact was checked when saved (isSecurityContact). */
export function securityPage(x: SecurityPageInput): string {
  const w = WORDS[x.language];
  const theme = x.theme !== DEFAULT_THEME && /^[a-z0-9-]+$/.test(x.theme) ? ` data-console-theme="${x.theme}"` : "";
  // Relative to the page (/security), so that they follow it behind a path prefix.
  const sheets = x.stylesheets ? `<link rel="stylesheet" href="admin/fonts/fonts.css">\n<link rel="stylesheet" href="admin/themes.css">\n` : "";
  const nav = PAGE_LANGUAGES.map((l) =>
    l === x.language ? `<a href="?lang=${l}" hreflang="${l}" lang="${l}" aria-current="page">${LANGUAGE_NAMES[l]}</a>` : `<a href="?lang=${l}" hreflang="${l}" lang="${l}">${LANGUAGE_NAMES[l]}</a>`,
  ).join("");
  const list = (items: string[]) => `<ul>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>`;
  const uri = x.contact ? contactUri(x.contact) : null;
  const shown = x.contact ? x.contact.replace(/^mailto:/i, "") : null;
  const where = uri
    ? `<p class="contact">${escapeHtml(w.writeTo)} ${link(uri, shown!)}.</p>`
    : `<p>${escapeHtml(w.noContact)}</p>`;
  return `<!doctype html>
<html lang="${x.language}"${theme}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(w.title)}</title>
${sheets}<style>${STYLE}</style>
</head>
<body>
<main>
<nav aria-label="${escapeHtml(w.languageNav)}">${nav}</nav>
<div class="card">
<h1>${escapeHtml(w.title)}</h1>
<p>${escapeHtml(w.intro)}</p>
${x.operator ? `<p>${escapeHtml(w.runBy(x.operator))}</p>` : ""}
<h2>${escapeHtml(w.whereTitle)}</h2>
${where}
<p>${escapeHtml(w.projectToo)} ${link(PROJECT_REPORT_URL, PROJECT_REPORT_URL.replace(/^https:\/\//, ""))}</p>
<p>${escapeHtml(w.csirt)} ${link(CSIRT_REPORT_URL, CSIRT_REPORT_URL.replace(/^https:\/\//, ""))}. ${link(CSIRT_POLICY_URL, w.csirtPolicy)}.</p>
<h2>${escapeHtml(w.includeTitle)}</h2>
${list(w.include)}
<h2>${escapeHtml(w.expectTitle)}</h2>
${list(w.expect)}
<h2>${escapeHtml(w.rulesTitle)}</h2>
${list(w.rules)}
<p>${escapeHtml(w.safeHarbour)}</p>
<h2>${escapeHtml(w.versionsTitle)}</h2>
<p>${escapeHtml(w.versions(x.supportMonths))}</p>
<h2>${escapeHtml(w.sbomTitle)}</h2>
<p>${escapeHtml(w.sbom)}</p>
<ul><li>${link(releaseUrl(x.version), w.thisRelease(x.version))}</li><li>${link(`${PROJECT_URL}/releases`, w.allReleases)}</li></ul>
</div>
</main>
</body>
</html>
`;
}
