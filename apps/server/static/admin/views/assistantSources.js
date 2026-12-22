// ------------------------------------------------------------------ an assistant's sources outside the organisation
// National laws (lawSources, 1.0.54) and official websites (officialSources, 1.0.50) in the Knowledge category of the
// assistant form: on or off, the starter list in one click, the articles or websites chosen, and how many readings or
// searches a conversation and a day may use. Both are sent whole on every save, as the API replaces each whole.
import { tx } from "../lib/i18n.js";
import { announce, h, lines } from "../lib/ui.js";
import { group } from "../lib/sections.js";
import { check as tick, field, row } from "../lib/form.js";

/** As @m-ai-a/protocol (DEFAULT_LAW_SOURCES, DEFAULT_OFFICIAL_SOURCES and their limits): a test holds them the same. */
export const LAW_DEFAULTS = Object.freeze({ enabled: false, provider: "normattiva", perConversation: 6, perDay: 300, articles: [] });
export const OFFICIAL_DEFAULTS = Object.freeze({ enabled: false, domains: [], perConversation: 3, perDay: 100 });
export const LIMITS = Object.freeze({
  law: { perConversation: [1, 20], perDay: [1, 5000], articles: 100 },
  official: { perConversation: [1, 10], perDay: [1, 5000], domains: 40 },
});

/** MUNICIPAL_LAW_ARTICLES of @m-ai-a/protocol: the articles a Comune in Italy is asked about most. */
export const STARTER_ARTICLES = Object.freeze([
  { topic: "Autocertificazione al posto dei certificati", ref: "urn:nir:presidente.repubblica:decreto:2000-12-28;445~art46" },
  { topic: "Dichiarazione sostitutiva dell'atto di notorietà", ref: "urn:nir:presidente.repubblica:decreto:2000-12-28;445~art47" },
  { topic: "Accesso ai documenti amministrativi: chi ne ha diritto", ref: "urn:nir:stato:legge:1990-08-07;241~art22" },
  { topic: "Accesso ai documenti amministrativi: come si chiede, tempi e ricorsi", ref: "urn:nir:stato:legge:1990-08-07;241~art25" },
  { topic: "Silenzio assenso: quando una domanda si intende accolta se il Comune non risponde", ref: "urn:nir:stato:legge:1990-08-07;241~art20" },
  { topic: "Informazione ambientale (aria, acqua, rifiuti, inquinamento): chiunque può chiederla, senza dichiarare un interesse", ref: "urn:nir:stato:decreto.legislativo:2005-08-19;195~art3" },
  { topic: "Accesso civico e accesso civico generalizzato (FOIA) a dati e documenti non ambientali", ref: "urn:nir:stato:decreto.legislativo:2013-03-14;33~art5" },
  { topic: "Multe: pagamento ridotto entro 5 giorni", ref: "urn:nir:stato:decreto.legislativo:1992-04-30;285~art202" },
  { topic: "Ricorso al prefetto contro una multa", ref: "urn:nir:stato:decreto.legislativo:1992-04-30;285~art203" },
  { topic: "Ricorso al giudice di pace contro una multa", ref: "urn:nir:stato:decreto.legislativo:1992-04-30;285~art204bis" },
  { topic: "Cambio di residenza: entro quando dichiararlo", ref: "urn:nir:presidente.repubblica:decreto:1989-05-30;223:1~art13" },
  { topic: "Cambio di residenza: in quanti giorni il Comune lo registra", ref: "urn:nir:stato:decreto.legge:2012-02-09;5~art5" },
  { topic: "SPID e accesso ai servizi online", ref: "urn:nir:stato:decreto.legislativo:2005-03-07;82~art64" },
  { topic: "Permesso di soggiorno", ref: "urn:nir:stato:decreto.legislativo:1998-07-25;286~art5" },
  { topic: "Poteri e ordinanze del sindaco", ref: "urn:nir:stato:decreto.legislativo:2000-08-18;267~art50" },
  { topic: "Opposizione al verbale davanti al giudice di pace: termini", ref: "urn:nir:stato:decreto.legislativo:2011-09-01;150~art7" },
]);

/** PUBLIC_ADMINISTRATION_DOMAINS of @m-ai-a/protocol: national bodies' websites for public administration in Italy. */
export const STARTER_DOMAINS = Object.freeze([
  "normattiva.it",
  "gazzettaufficiale.it",
  "governo.it",
  "interno.gov.it",
  "anagrafenazionale.interno.it",
  "agenziaentrate.gov.it",
  "inps.it",
  "inail.it",
  "salute.gov.it",
  "mit.gov.it",
  "ilportaledellautomobilista.it",
  "esteri.it",
  "poliziadistato.it",
  "lavoro.gov.it",
  "mim.gov.it",
  "agid.gov.it",
  "garanteprivacy.it",
]);

/** An article's identifier as the API takes it (LawArticleRef in @m-ai-a/protocol). */
export const ARTICLE_REF = /^urn:nir:[a-z.]+:[a-z.]+:\d{4}-\d{2}-\d{2};[0-9a-z]+(?::\d+)?~art\d+[a-z]*$/i;

/**
 * The article's identifier in what was typed or pasted: a link to the article on normattiva.it (also with its
 * characters escaped, %3B for «;») or the identifier itself, in small letters. Anything else is given back as typed,
 * so the server's answer names the field.
 */
export function articleRef(text) {
  const typed = String(text ?? "").trim();
  let plain = typed;
  try {
    plain = decodeURIComponent(typed);
  } catch {
    // A «%» that escapes nothing: read as typed.
  }
  const found = /urn:nir:[^!@\s()[\]?&#]+~art[0-9a-z]+/i.exec(plain)?.[0].toLowerCase();
  return found && ARTICLE_REF.test(found) ? found : typed;
}

/** A website as the API keeps it, for telling two lines apart: no scheme, path, port or «www.», in small letters. */
export const siteKey = (text) =>
  String(text ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\./, "")
    .replace(/\.$/, "");

/** `have` with what of `starter` it lacks added at its end, in the starter's order, up to `max` in all. */
export function withStarter(have, starter, key, max) {
  const seen = new Set(have.map(key));
  const out = [...have];
  for (const x of starter) {
    if (out.length >= max) break;
    if (seen.has(key(x))) continue;
    seen.add(key(x));
    out.push(x);
  }
  return out;
}

/** The websites of the field, one per line, each once. */
export function sitesOf(text) {
  const seen = new Set();
  return lines(text).filter((s) => {
    const k = siteKey(s);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** A whole number within [min, max], else `fallback` (the saved value): a field the browser does not check (its part is off). */
function count(el, [min, max], fallback) {
  const n = Number(el.value);
  return el.value.trim() !== "" && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

let ids = 0;

/**
 * The two groups for the Knowledge category (`groups`) and their values for the save (`body()`: lawSources and
 * officialSources). `a`: the assistant as GET gives it, or null for a new one (the defaults).
 */
export function sourcesSection(a) {
  const law = { ...LAW_DEFAULTS, ...(a?.lawSources ?? {}) };
  const official = { ...OFFICIAL_DEFAULTS, ...(a?.officialSources ?? {}) };
  /** A change the list makes itself (a row added or removed), for the form's unsaved-changes guard. */
  const changed = (el) => el.dispatchEvent(new Event("change", { bubbles: true }));
  const number = (name, value, [min, max]) => h("input", { type: "number", name, value: String(value), min: String(min), max: String(max), step: "1", inputmode: "numeric", required: true });

  // ---- National laws: the articles chosen, one row each (what people ask, the article's link), under column headings.
  const lawOn = h("input", { type: "checkbox", name: "lawSources.enabled", checked: law.enabled });
  const heads = [tx("What people ask"), tx("Link to the article on Normattiva")].map((text) => h("span", { id: `law-head-${++ids}`, text }));
  const head = h("div", { class: "fm-pair fm-pair-head" }, ...heads, h("span", { class: "btn", "aria-hidden": "true", style: "visibility:hidden", text: "×" }));
  const rows = h("div", { class: "fm-pairs" }, head);
  /** The rows in their order: { el, topic, ref }. */
  const list = [];
  const articleOf = (r) => ({ topic: r.topic.value.trim(), ref: articleRef(r.ref.value) });
  const wrongRef = tx("Paste the link to the article from normattiva.it: it contains «urn:nir:» and ends with the article's number, such as ~art22.");
  const articleRow = (x = { topic: "", ref: "" }) => {
    const topic = h("input", { value: x.topic, minlength: "2", maxlength: "200", required: true, dir: "auto", placeholder: tx("e.g. {0}", tx("Fines: reduced payment within 5 days")), "aria-labelledby": heads[0].id });
    const ref = h("input", { value: x.ref, maxlength: "500", required: true, spellcheck: "false", autocapitalize: "off", placeholder: tx("e.g. {0}", "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art22"), "aria-labelledby": heads[1].id });
    const checkRef = () => ref.setCustomValidity(ref.value.trim() && !ARTICLE_REF.test(articleRef(ref.value)) ? wrongRef : "");
    ref.addEventListener("input", checkRef);
    // A pasted link becomes the identifier it holds once the field is left: what is saved, and shown after a reload.
    ref.addEventListener("change", () => {
      const r = articleRef(ref.value);
      if (r !== ref.value && ARTICLE_REF.test(r)) ref.value = r;
      checkRef();
    });
    checkRef();
    const r = { topic, ref };
    r.el = h(
      "div",
      { class: "fm-pair" },
      topic,
      ref,
      h("button", {
        type: "button",
        class: "btn",
        text: "×",
        title: tx("Remove this article"),
        "aria-label": tx("Remove this article"),
        onclick: () => {
          const at = list.indexOf(r);
          list.splice(at, 1);
          r.el.remove();
          sync();
          changed(rows);
          const near = list[at] ?? list[at - 1];
          (near ? near.topic : addArticle).focus();
        },
      }),
    );
    list.push(r);
    rows.append(r.el);
    return r;
  };
  const addArticle = h("button", {
    type: "button",
    class: "btn",
    text: tx("Add an article"),
    onclick: () => {
      articleRow().topic.focus();
      sync();
      changed(rows);
    },
  });
  const addStarter = h("button", {
    type: "button",
    class: "btn",
    text: tx("Add the starter list for a Comune ({0} articles)", STARTER_ARTICLES.length),
    onclick: () => {
      const have = list.map(articleOf);
      const next = withStarter(have, STARTER_ARTICLES, (x) => x.ref, LIMITS.law.articles);
      for (const x of next.slice(have.length)) articleRow(x);
      sync();
      changed(rows);
      announce(tx("Articles added: {0}.", next.length - have.length));
      addArticle.focus();
    },
  });
  /** The rows' names after their place in the list (lawSources.articles.N.…), so the server's errors land on them; the buttons as the list allows. */
  const sync = () => {
    list.forEach(({ topic, ref }, i) => {
      topic.name = `lawSources.articles.${i}.topic`;
      ref.name = `lawSources.articles.${i}.ref`;
      topic.dataset.label = tx("Article {0}: what people ask", i + 1);
      ref.dataset.label = tx("Article {0}: link", i + 1);
    });
    head.hidden = !list.length;
    const refs = new Set(list.map((r) => articleOf(r).ref));
    addArticle.disabled = list.length >= LIMITS.law.articles;
    addStarter.disabled = list.length >= LIMITS.law.articles || STARTER_ARTICLES.every((x) => refs.has(x.ref));
  };
  for (const x of law.articles.slice(0, LIMITS.law.articles)) articleRow(x);
  sync();
  const lawPerConversation = number("lawSources.perConversation", law.perConversation, LIMITS.law.perConversation);
  const lawPerDay = number("lawSources.perDay", law.perDay, LIMITS.law.perDay);
  const lawMore = h(
    "fieldset",
    { class: "fm-when" },
    h(
      "fieldset",
      { class: "fm-group" },
      h("legend", { text: tx("Articles for common questions (optional)") }),
      h("span", { class: "hint", text: tx("Read first when a question fits. For other questions the assistant finds the article itself.") }),
      rows,
      h("div", { class: "row" }, addArticle, addStarter),
    ),
    row(
      field(tx("Articles read per conversation, at most"), lawPerConversation, tx("Default: {0}.", LAW_DEFAULTS.perConversation)),
      field(tx("Articles read per day, at most"), lawPerDay, tx("All conversations together. Default: {0}.", LAW_DEFAULTS.perDay)),
    ),
  );

  // ---- Official websites: one per line.
  const officialOn = h("input", { type: "checkbox", name: "officialSources.enabled", checked: official.enabled });
  const sites = h("textarea", { name: "officialSources.domains", rows: "6", required: true, spellcheck: "false", autocapitalize: "off", placeholder: tx("e.g. {0}", "interno.gov.it"), value: official.domains.join("\n") });
  const addSites = h("button", {
    type: "button",
    class: "btn",
    text: tx("Add the starter list for public administration in Italy ({0} sites)", STARTER_DOMAINS.length),
    onclick: () => {
      const have = sitesOf(sites.value);
      const next = withStarter(have, STARTER_DOMAINS, siteKey, LIMITS.official.domains);
      sites.value = next.join("\n");
      syncSites();
      sites.dispatchEvent(new Event("input", { bubbles: true }));
      announce(tx("Websites added: {0}.", next.length - have.length));
      sites.focus();
    },
  });
  const syncSites = () => {
    const have = sitesOf(sites.value);
    const keys = new Set(have.map(siteKey));
    addSites.disabled = have.length >= LIMITS.official.domains || STARTER_DOMAINS.every((d) => keys.has(d));
  };
  sites.addEventListener("input", syncSites);
  syncSites();
  const officialPerConversation = number("officialSources.perConversation", official.perConversation, LIMITS.official.perConversation);
  const officialPerDay = number("officialSources.perDay", official.perDay, LIMITS.official.perDay);
  const officialMore = h(
    "fieldset",
    { class: "fm-when" },
    field(tx("Websites"), sites, tx("One per line, up to {0}. inps.it also covers servizi2.inps.it.", LIMITS.official.domains)),
    h("div", { class: "row" }, addSites, h("span", { class: "muted small", text: tx("Add your region's own website by hand.") })),
    row(
      field(tx("Searches per conversation, at most"), officialPerConversation, tx("Default: {0}.", OFFICIAL_DEFAULTS.perConversation)),
      field(tx("Searches per day, at most"), officialPerDay, tx("All conversations together. Default: {0}.", OFFICIAL_DEFAULTS.perDay)),
    ),
  );

  // What a part needs shows while it is on; off, its fields are not checked by the browser (disabled), and kept.
  const shows = (on, more) => {
    const set = () => {
      more.hidden = !on.checked;
      more.disabled = !on.checked;
    };
    on.addEventListener("change", set);
    set();
  };
  shows(lawOn, lawMore);
  shows(officialOn, officialMore);

  return {
    groups: [
      group(
        tx("National laws"),
        tx("When your documents do not answer a question that a national law governs, the assistant reads the article in force on Normattiva and answers with its link."),
        tick(
          lawOn,
          tx("Read the laws on Normattiva"),
          tx("Only the law and the article number are sent to Normattiva, never what visitors write."),
          tx("An answer names only the laws it read: any other law is taken out before the answer is shown. A follow-up question keeps the articles the previous answer relied on."),
        ),
        lawMore,
      ),
      group(
        tx("Official websites"),
        tx("When your documents do not answer, the assistant can search the official public websites listed here, such as ministries and national agencies."),
        tick(
          officialOn,
          tx("Search the official websites"),
          tx("The search words go to the AI provider's web search, and each search has a cost on its account."),
          tx("It works with AI models that can search the web; with the Private model type it never searches. E-mail addresses, phone numbers and other personal data are taken out of the search words."),
        ),
        officialMore,
      ),
    ],
    /** lawSources and officialSources as the API takes them; off, a row not filled in is left out (it is not read anyway). */
    body: () => ({
      lawSources: {
        enabled: lawOn.checked,
        provider: law.provider,
        perConversation: count(lawPerConversation, LIMITS.law.perConversation, law.perConversation),
        perDay: count(lawPerDay, LIMITS.law.perDay, law.perDay),
        articles: list
          .map(articleOf)
          .filter((x) => lawOn.checked || (x.topic.length >= 2 && ARTICLE_REF.test(x.ref))),
      },
      officialSources: {
        enabled: officialOn.checked,
        domains: sitesOf(sites.value),
        perConversation: count(officialPerConversation, LIMITS.official.perConversation, official.perConversation),
        perDay: count(officialPerDay, LIMITS.official.perDay, official.perDay),
      },
    }),
  };
}
