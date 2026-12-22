// When a file of the page does not load (the server too busy to take every request of a first visit, 503 or 508; a
// connection lost), the page asks for itself again, three times at most and a little later each time; after that it says
// so, with a button. Before this a file missing left the page blank. First, so a script after this one that fails is seen;
// a stylesheet before it that failed is seen from its missing rules.
(() => {
  const TRIES = "m-ai-a-admin-reloads";
  const WAITS_MS = [800, 2500, 6000];
  const tries = () => { try { return Number(sessionStorage.getItem(TRIES)) || 0; } catch { return WAITS_MS.length; } };
  let failed = false;
  const again = () => {
    if (failed) return;
    failed = true;
    const n = tries();
    if (n < WAITS_MS.length) {
      try { sessionStorage.setItem(TRIES, String(n + 1)); } catch {}
      setTimeout(() => location.reload(), WAITS_MS[n] * (0.75 + Math.random() / 2));
      return;
    }
    const say = () => {
      const app = document.getElementById("app");
      // The console is up without that file: its page stays.
      if (!app || app.childElementCount) return;
      const lang = (() => { try { return localStorage.getItem("m-ai-a-admin-lang"); } catch { return null; } })() || navigator.language || "en";
      const [text, button] = { it: ["Il server è molto occupato e la pagina non si è caricata del tutto.", "Riprova"], zh: ["服务器繁忙，页面没有完全加载。", "重试"] }[lang.slice(0, 2).toLowerCase()] ?? ["The server is very busy and the page did not load completely.", "Try again"];
      const box = document.createElement("div");
      box.setAttribute("role", "alert");
      box.style.cssText = "max-width:26rem;margin:20vh auto 0;padding:0 1rem;text-align:center;font:1rem/1.5 system-ui,sans-serif";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn";
      retry.textContent = button;
      retry.addEventListener("click", () => {
        try { sessionStorage.removeItem(TRIES); } catch {}
        location.reload();
      });
      const p = document.createElement("p");
      p.textContent = text;
      box.append(p, retry);
      app.append(box);
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", say);
    else say();
  };
  // Loading errors do not bubble: caught on their way down. Only the page's own script and stylesheets, while it loads:
  // not a picture, nor what a page asks for later and answers for itself (the passkeys' script).
  const missed = ({ target: t }) => {
    if ((t instanceof HTMLScriptElement && !t.src.includes("/vendor/")) || (t instanceof HTMLLinkElement && t.rel === "stylesheet")) again();
  };
  window.addEventListener("error", missed, true);
  if ([...document.querySelectorAll("link[rel=stylesheet]")].some((l) => l.sheet === null)) again();
  // Loaded whole: the next failure starts from the first wait.
  window.addEventListener("load", () => {
    window.removeEventListener("error", missed, true);
    if (!failed) try { sessionStorage.removeItem(TRIES); } catch {}
  });
})();
// Alias until 1.0.48: the console's keys kept under its old name (sign-in, language, theme, brand, inbox state) move
// to the new one, once, before anything reads them. A value under the new name wins; the old key is deleted.
for (const kind of ["localStorage", "sessionStorage"]) {
  try {
    const s = window[kind];
    const old = [];
    for (let i = 0; i < s.length; i++) if (s.key(i)?.startsWith("embed-assistant-admin-")) old.push(s.key(i)); // alias until 1.0.48
    for (const k of old) {
      const now = `m-ai-a-admin-${k.slice("embed-assistant-admin-".length)}`; // alias until 1.0.48
      if (s.getItem(now) === null) s.setItem(now, s.getItem(k));
      s.removeItem(k);
    }
  } catch {}
}
// Applies the console theme picked in the menu before the page paints (no flash of the other theme).
try {
  const theme = localStorage.getItem("m-ai-a-admin-theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
} catch {}
// Applies the last brand (accent colours, tab icon, name) before the page paints; lib/brand.js keeps it.
// Loaded after admin.css, so the brand's colours come later and win.
try {
  const cache = JSON.parse(localStorage.getItem("m-ai-a-admin-brand") || "{}");
  // Signed in in this tab: with its own credential, or on the browser's console session (lib/session.js).
  const entry = ((sessionStorage.getItem("m-ai-a-admin-key") || sessionStorage.getItem("m-ai-a-admin-cookie")) && cache.console) || cache.signin;
  if (entry && typeof entry.css === "string" && entry.css) {
    const style = document.createElement("style");
    style.id = "brand-style";
    style.textContent = entry.css;
    document.head.append(style);
  }
  const brand = (entry && entry.brand) || {};
  // The organization's logo and name, else the installation's mark (its sign-in page's logo and name); lib/brand.js
  // checks that the picture loads and sets the built-in icon when it does not.
  const page = (brand.page && typeof brand.page === "object" && brand.page) || {};
  const logo = brand.logo || page.logo;
  const link = document.querySelector("link[rel=icon]");
  if (link && typeof logo === "string" && /^data:image\/(png|jpeg|webp);base64,/.test(logo)) {
    link.href = logo;
    link.type = logo.slice(5, logo.indexOf(";"));
  } else if (link && typeof logo === "string" && /^\/(?![/\\])[\w\-./%~@+]*(?:\?[\w\-./%~@+=&]*)?$/.test(logo) && !/(^|\/)\.\.(\/|$|\?)/.test(logo)) {
    // An address on this server: the sign-in page's logo, or the installation's mark.
    link.href = logo;
    link.removeAttribute("type");
  }
  const name = brand.name || page.logoName;
  if (typeof name === "string" && name) document.title = name;
} catch {}
