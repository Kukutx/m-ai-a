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
// The side menu as wide as it was left in this browser, or folded to its icons, before the page paints (lib/side.js).
try {
  const side = JSON.parse(localStorage.getItem("m-ai-a-admin-side") || "{}");
  if (Number.isFinite(side.width)) document.documentElement.style.setProperty("--side-set", `${side.width}px`);
  if (side.rail === true && matchMedia("(min-width: 901px)").matches) document.documentElement.dataset.side = "rail";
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
