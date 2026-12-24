// The script of the demo page (demo.html), a page a host would own: it draws ordinary site
// content, and the assistant arrives from one script tag. Without parameters it shows the example
// sites the server has installed, in the browser's language when the gallery has it (?lang=it or
// ?lang=en chooses, ?site=<template> picks a site); ?gallery=template:wgt_...,... names the sites and
// widgets itself; ?widget=wgt_... shows a single generic page for one widget. Page, chat and the
// questions offered are always in one language: the one the chat shows (single). A file of its own,
// as the page's Content-Security-Policy runs no inline script.
const params = new URLSearchParams(location.search);
// The single page's own words, per language (English for another); its colour is the chat's, else demo.html's --accent.
const PRODUCTS = {
  en: {
    lang: "en", brand: "Sample page", kind: "Any website or app", nav: ["Docs", "Pricing", "Support"],
    headline: "A sample page with the assistant embedded",
    lead: "This page stands in for any existing website. The chat button in the corner comes from one script tag.",
    topics: [
      { title: "One script tag", summary: "Works with any framework, CMS or static site. The UI lives in a Shadow DOM and never clashes with page styles." },
      { title: "Grounded answers", summary: "Answers come from your own knowledge sources, with numbered citations." },
      { title: "Any model", summary: "Claude, any OpenAI-compatible endpoint, local models, or the built-in offline mode." },
    ],
  },
  it: {
    lang: "it", brand: "Pagina di prova", kind: "Qualsiasi sito o app", nav: ["Servizi", "Notizie", "Contatti"],
    headline: "Una pagina di prova con l’assistente inserito",
    lead: "Questa pagina sta al posto di un sito esistente. Il pulsante della chat nell’angolo arriva da un solo tag script.",
    topics: [
      { title: "Un solo tag script", summary: "Funziona con qualsiasi framework, CMS o sito statico. L’interfaccia vive in uno Shadow DOM e non interferisce con gli stili della pagina." },
      { title: "Risposte dalle fonti", summary: "Le risposte vengono dalle fonti di conoscenza configurate, con citazioni numerate." },
      { title: "Qualsiasi modello", summary: "Claude, qualsiasi servizio compatibile con OpenAI, modelli locali o la modalità senza modello." },
    ],
  },
};
// The page's own words in each language of the gallery (the sites' texts come from /demo/sites.json); English for another.
const LABELS = {
  en: {
    bar: "One widget, many kinds of site:",
    ask: (q) => `Ask “${q}”`,
    knows: "What the assistant knows on this site",
    footer: (s) => `${s.brand} is a fictional ${s.kind.toLowerCase()} made for this demo. Each site has its own knowledge, assistant settings and widget theme; the code is the same.`,
  },
  it: {
    bar: "Lo stesso assistente, siti di ogni tipo:",
    ask: (q) => `Chiedi «${q}»`,
    knows: "Cosa sa l’assistente di questo sito",
    footer: (s) => `${s.brand} è un sito fittizio creato per questa demo. Ogni sito ha contenuti, impostazioni dell’assistente e colori propri; il codice è lo stesso.`,
  },
};
const el = (tag, props, text) => Object.assign(document.createElement(tag), props, text === undefined ? {} : { textContent: text });
const baseLanguage = (l) => (l || "").trim().toLowerCase().split(/[-_]/)[0];

/** Draws the page (again, in another language, for the single page); `site.asks`: the questions' language, else the page's. */
function render(site, others, current) {
  const lang = site.lang || "en";
  const t = LABELS[lang] ?? LABELS.en;
  // The language of the page's words; the chat's is given on its script tag (data-locale).
  document.documentElement.lang = lang;
  document.querySelector("#tabs strong").textContent = t.bar;
  document.title = `${site.brand} · M-AI-A demo`;
  document.documentElement.style.setProperty("--accent", site.accent ?? "");
  const nav = document.getElementById("nav");
  const logo = el("div", { className: "logo" });
  logo.append(el("i"), el("span", { style: "color:inherit;font-weight:600;font-size:inherit" }, site.brand));
  nav.replaceChildren(logo, ...site.nav.map((n) => el("span", {}, n)));
  document.getElementById("kind").textContent = site.kind;
  document.getElementById("headline").textContent = site.headline;
  document.getElementById("lead").textContent = site.lead;
  const ask = document.getElementById("ask");
  // Questions in a language the page has no words for stand alone (no «Ask» of another language around them).
  const asks = site.asks ?? lang;
  ask.lang = asks;
  ask.replaceChildren(...site.suggestions.map((q) => {
    const b = el("button", { type: "button" }, asks === lang ? t.ask(q) : q);
    b.onclick = () => window.MAiA?.ask(q);
    return b;
  }));
  document.getElementById("topicsTitle").textContent = others ? t.knows : "";
  document.getElementById("topics").replaceChildren(...site.topics.map((c) => {
    const card = el("div", { className: "card" });
    card.append(el("h3", {}, c.title), el("p", {}, c.summary));
    return card;
  }));
  if (others) {
    document.getElementById("footer").textContent = t.footer(site);
    const tabs = document.getElementById("tabs");
    for (const o of others) {
      const u = new URLSearchParams(params);
      u.set("site", o.template);
      const a = el("a", { href: `?${u}` }, o.brand);
      a.append(el("span", {}, o.kind));
      if (o.template === current) a.setAttribute("aria-current", "page");
      tabs.append(a);
    }
    document.getElementById("gallery").hidden = false;
    tabs.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  }
}

function embed(widget) {
  const s = document.createElement("script");
  s.src = "/widget/loader.js";
  s.async = true;
  s.dataset.widgetId = widget;
  for (const k of ["locale", "mode", "position", "accentColor", "open", "preset"]) if (params.get(k)) s.dataset[k] = params.get(k);
  document.body.appendChild(s);
  lookWidget = widget;
  lookChoices();
}

// The widget's looks to compare on the same assistant (1.0.55): as its settings say, or the Mascot design (?preset=mascot,
// the page's data-preset: the widget's own pictures, else the installation's). A link each, so the choice stays in the
// address; in the page's language, English for another. Drawn again when the page changes language. Offered only when
// the Mascot look has a picture to show for the widget (its own, or the installation's): without one it would be the
// same chat with a coloured header.
const LOOKS = {
  en: { title: "Widget look:", set: "As set", mascot: "Mascot" },
  it: { title: "Aspetto del widget:", set: "Come impostato", mascot: "Mascotte" },
};
let lookWidget = null;
let lookPictured = null;
const mascotPictured = () =>
  (lookPictured ??= fetch(`/v1/widgets/${encodeURIComponent(lookWidget)}/config?preset=mascot`, { credentials: "omit" })
    .then((r) => (r.ok ? r.json() : null))
    .then((c) => !!(c?.theme?.iconUrl || c?.theme?.headerIconUrl || c?.theme?.welcomeImageUrl))
    .catch(() => false));
async function lookChoices() {
  const chosen = params.get("preset") === "mascot" ? "mascot" : "";
  if (!lookWidget || (!chosen && !(await mascotPictured()))) return;
  const t = LOOKS[document.documentElement.lang] ?? LOOKS.en;
  const links = [["", t.set], ["mascot", t.mascot]].map(([preset, text]) => {
    const u = new URLSearchParams(params);
    if (preset) u.set("preset", preset);
    else u.delete("preset");
    const a = el("a", { href: `?${u}` }, text);
    if (preset === chosen) a.setAttribute("aria-current", "true");
    return a;
  });
  document.getElementById("lookChoices").replaceChildren(el("strong", {}, t.title), ...links);
  document.getElementById("looks").hidden = false;
}

async function start() {
  const gallery = (params.get("gallery") ?? "").split(",").map((p) => p.split(":")).filter((p) => p.length === 2 && p[1]);
  const widget = params.get("widget");
  if (gallery.length || !widget) {
    const all = await fetch("/demo/sites.json").then((r) => (r.ok ? r.json() : [])).catch(() => []);
    // The widgets named in the address, else those of the gallery installed on this server.
    const explicit = new Map(gallery);
    const installed = all.filter((s) => (gallery.length ? explicit.has(s.template) : s.widgetId));
    const offered = [...new Set(installed.map((s) => s.lang))];
    // ?lang, else the browser's languages in order; an address naming its widgets is English (the links seed printed).
    const chosen = params.get("lang") || params.get("locale");
    const asked = chosen ? [chosen] : gallery.length ? ["en"] : [...(navigator.languages ?? []), navigator.language];
    const lang = asked.map(baseLanguage).find((l) => offered.includes(l)) ?? (offered.includes("en") ? "en" : offered[0]);
    // A site asked for that this language lacks is shown in a language that has it, with that language's sites only.
    const selected = params.get("site");
    const has = (l) => installed.some((s) => s.lang === l && s.template === selected);
    const shown = !selected || has(lang) ? lang : (offered.find(has) ?? lang);
    if (shown !== lang) params.set("lang", shown);
    const sites = installed.filter((s) => s.lang === shown);
    const current = sites.find((s) => s.template === selected) ?? sites[0];
    if (current) {
      render(current, sites, current.template);
      // The chat in the site's language, as its texts and questions are.
      params.set("locale", current.lang);
      embed(explicit.get(current.template) || current.widgetId);
      return;
    }
  }
  if (widget) {
    const { lang, own, questions, accent } = await single(widget);
    // The page in a language, and the look switch in its words (nothing yet before the chat is embedded).
    const draw = (l) => {
      render({ ...(PRODUCTS[l] ?? PRODUCTS.en), ...(accent ? { accent } : {}), suggestions: questions(l), asks: l }, null, null);
      lookChoices();
    };
    draw(lang);
    // The chat in the same language, unless its own setting decides it (as on any site).
    if (!own) params.set("locale", lang);
    embed(widget);
    follow(widget, lang, draw);
  } else {
    render({ ...PRODUCTS.en, suggestions: [] }, null, null);
    document.getElementById("warn").hidden = false;
  }
}

/**
 * The language of the single page for one widget, the one its chat shows, and the questions the widget suggests in each
 * language (none in a language without its own list). `own`: the chat's own setting decides it, ?locale (the language
 * asked for) or, for a widget with texts in one language, its default language: page and questions take it, with no
 * questions when it has none (never questions in another language). Otherwise the page chooses, for page, chat and
 * questions alike (as a widget with several takes a site's language): of the languages the widget has texts in (its main
 * texts' and each version's), in the order of the browser's, its default language, its main texts' language and the
 * others, the first, as the chat itself takes it on a site; its questions, or none when it has none of its own (a
 * language without questions never gives way to one with them: the chat would not).
 * `accent`: the chat's colour, for the page's.
 */
async function single(widget) {
  const cfg = await fetch(`/v1/widgets/${encodeURIComponent(widget)}/config`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const main = baseLanguage(cfg?.mainLocale);
  const versions = Object.entries(cfg?.texts ?? {}).map(([l, t]) => [baseLanguage(l), t]);
  const offered = [...new Set([main, ...versions.map(([l]) => l)])].filter(Boolean);
  const questions = (l) =>
    ((l === main ? cfg?.assistant?.suggestions : versions.find(([v]) => v === l)?.[1]?.suggestions) ?? []).filter((q) => typeof q === "string" && q.trim());
  const browser = [...(navigator.languages ?? []), navigator.language];
  const locale = baseLanguage(params.get("locale"));
  const many = offered.length > 1;
  const own = (many ? offered.includes(locale) && locale : locale || baseLanguage(cfg?.defaultLocale)) || "";
  const asked = [...browser, cfg?.defaultLocale, main, ...offered].map(baseLanguage).filter((l) => offered.includes(l));
  const lang = own || (asked[0] ?? (browser.map(baseLanguage).find(Boolean) || "en"));
  // The page in the chat's colour (?accentColor, else its saved one), as a site in its brand colour.
  const accent = [params.get("accentColor"), cfg?.theme?.accentColor].find((c) => /^#[0-9a-f]{6}$/i.test(c ?? ""));
  return { lang, own: !!own || !!locale, questions, accent };
}

/**
 * Page and questions follow the language the chat shows (its host element, [data-m-ai-a], carries it as lang): a
 * visitor who picks another language in its menu, now or on an earlier visit, sees them in it too (no questions when it
 * has none of its own).
 */
function follow(widget, shown, draw) {
  new MutationObserver(() => {
    const l = baseLanguage(document.querySelector(`[data-m-ai-a="${CSS.escape(widget)}"]`)?.lang);
    if (l && l !== shown) draw((shown = l));
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["lang"] });
}
start();
