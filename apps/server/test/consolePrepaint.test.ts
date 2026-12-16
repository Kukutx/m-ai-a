// @vitest-environment happy-dom
/**
 * Console (1.0.52): before the page paints, theme.js puts the last brand on the tab, from the brand kept in the browser:
 * the organization's logo and name, else the installation's mark (its sign-in page's logo and name). Only an image
 * inline or an address on this server becomes the icon; otherwise the console's own icon and title stay. The console's
 * brand when this tab is signed in, else the sign-in page's.
 */
import { describe, expect, it, vi } from "vitest";

const LOGO = "data:image/png;base64,iVBORw0KGgo=";
const MARK = "/immagini/marchio.png";

/** The tab as theme.js leaves it, with `cache` kept and this tab signed in or not. */
async function firstPaint(cache: unknown, signedIn = false) {
  document.head.innerHTML = '<link rel="icon" href="./icon.svg" type="image/svg+xml">';
  document.title = "Console";
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("m-ai-a-admin-brand", JSON.stringify(cache));
  if (signedIn) sessionStorage.setItem("m-ai-a-admin-key", "key");
  vi.resetModules();
  await import("../static/admin/theme.js");
  const link = document.querySelector("link[rel=icon]")!;
  return { icon: link.getAttribute("href"), type: link.getAttribute("type"), title: document.title };
}

describe("the tab before the console paints", () => {
  it("shows the organization's logo and name, else the installation's mark", async () => {
    expect(await firstPaint({ signin: { brand: { name: "Comune di Esempio", logo: LOGO, page: { logo: MARK, logoName: "Marchio" } } } })).toEqual({
      icon: LOGO,
      type: "image/png",
      title: "Comune di Esempio",
    });
    expect(await firstPaint({ signin: { brand: { page: { logo: MARK, logoName: "Marchio" } } } })).toEqual({ icon: MARK, type: null, title: "Marchio" });
    // Each on its own: the organization's name with the mark's picture.
    expect(await firstPaint({ signin: { brand: { name: "Comune di Esempio", page: { logo: MARK, logoName: "Marchio" } } } })).toEqual({
      icon: MARK,
      type: null,
      title: "Comune di Esempio",
    });
  });

  it("keeps the console's own icon and title without a brand, and for a picture that is not this server's or not an image", async () => {
    const own = { icon: "./icon.svg", type: "image/svg+xml", title: "Console" };
    expect(await firstPaint({})).toEqual(own);
    for (const logo of ["https://other.example/x.png", "//other.example/x.png", "/a/../x.png", "data:image/svg+xml;base64,PHN2Zz4=", "javascript:alert(1)"])
      expect(await firstPaint({ signin: { brand: { page: { logo } } } }), logo).toEqual(own);
  });

  it("reads the console's brand in a tab that is signed in, the sign-in page's in one that is not", async () => {
    const cache = { signin: { brand: { page: { logoName: "Marchio" } } }, console: { brand: { name: "Comune di Esempio" } } };
    expect((await firstPaint(cache, true)).title).toBe("Comune di Esempio");
    expect((await firstPaint(cache, false)).title).toBe("Marchio");
  });
});
