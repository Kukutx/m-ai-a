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
