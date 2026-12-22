// The script of the demo page (demo.html), a page a host would own: it draws ordinary site
// content, and the assistant arrives from one script tag. Without parameters it shows the example
// sites the server has installed, in the browser's language when the gallery has it (?lang=it or
// ?lang=en chooses, ?site=<template> picks a site); ?gallery=template:wgt_...,... names the sites and
// widgets itself; ?widget=wgt_... shows a single generic page. A file of its own, as the page's
// Content-Security-Policy runs no inline script.
const params = new URLSearchParams(location.search);
const PRODUCT = {
  brand: "Your product", kind: "Any website or app", nav: ["Docs", "Pricing", "Support"],
  headline: "A demo page with the assistant embedded",
  lead: "This page stands in for any existing website. The chat button in the corner comes from one script tag.",
  accent: "#2563eb",
  topics: [
    { title: "One script tag", summary: "Works with any framework, CMS or static site. The UI lives in a Shadow DOM and never clashes with page styles." },
    { title: "Grounded answers", summary: "Answers come from your own knowledge sources, with numbered citations." },
    { title: "Any model", summary: "Claude, any OpenAI-compatible endpoint, local models, or the built-in offline mode." },
  ],
  suggestions: ["How do I embed the assistant?", "How do signed-in users work?"],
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

function render(site, others, current) {
  const lang = site.lang || "en";
  const t = LABELS[lang] ?? LABELS.en;
  // Before the widget loads: a widget without a language of its own takes the page's, so page and chat match.
  document.documentElement.lang = lang;
  document.querySelector("#tabs strong").textContent = t.bar;
  document.title = `${site.brand} · M-AI-A demo`;
  document.documentElement.style.setProperty("--accent", site.accent);
  const nav = document.getElementById("nav");
  const logo = el("div", { className: "logo" });
  logo.append(el("i"), el("span", { style: "color:inherit;font-weight:600;font-size:inherit" }, site.brand));
  nav.append(logo, ...site.nav.map((n) => el("span", {}, n)));
  document.getElementById("kind").textContent = site.kind;
  document.getElementById("headline").textContent = site.headline;
  document.getElementById("lead").textContent = site.lead;
  const ask = document.getElementById("ask");
  for (const q of site.suggestions) {
    const b = el("button", { type: "button" }, t.ask(q));
    b.onclick = () => window.MAiA?.ask(q);
    ask.append(b);
  }
  document.getElementById("topicsTitle").textContent = others ? t.knows : "";
  document.getElementById("topics").append(...site.topics.map((c) => {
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
    const asked = params.get("lang") ? [params.get("lang")] : gallery.length ? ["en"] : [...(navigator.languages ?? []), navigator.language];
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
      embed(explicit.get(current.template) || current.widgetId);
      return;
    }
  }
  render(PRODUCT, null, null);
  if (widget) embed(widget);
  else document.getElementById("warn").hidden = false;
}
start();
