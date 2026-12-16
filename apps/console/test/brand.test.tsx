// @vitest-environment happy-dom
// The console's own name and pictures (1.0.52): the organisation's, else the installation's mark, else the product's,
// in the menu, the tab and the sign-in screens; and the sign-in texts in the person's language only.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { ThemeProvider } from "../src/prefs";
import { PRODUCT_NAME, brandLogos, brandName, useTabIcon } from "../src/brand";
import { AuthLayout, BrandMark, SignInPreview, type SignInLook } from "../src/signin/AuthLayout";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const MARK = "/immagini/marchio.png";
const ORG_LOGO = "data:image/png;base64,iVBORw0KGgo=";

describe("the console's name and pictures", () => {
  it("are the organisation's, else the installation's mark, else the product's, each on its own", () => {
    expect(PRODUCT_NAME).toBe("M-AI-A");
    expect(brandName({ name: "Comune di Esempio", page: { logoName: "Marchio" } })).toBe("Comune di Esempio");
    expect(brandName({ name: null, page: { logoName: "Marchio" } })).toBe("Marchio");
    expect(brandName({ name: null, page: { logoName: null } })).toBe("M-AI-A");
    expect(brandName(undefined)).toBe("M-AI-A");
    expect(brandLogos({ logo: ORG_LOGO, page: { logo: MARK } })).toEqual([ORG_LOGO, MARK]);
    // Before signing in, the organisation's logo is an address.
    expect(brandLogos({ logoUrl: "/auth/brand/logo?v=1", logo: ORG_LOGO, page: { logo: MARK } })).toEqual(["/auth/brand/logo?v=1", MARK]);
    expect(brandLogos({ name: "Comune di Esempio", page: { logo: null } })).toEqual([]);
  });

  it("draw the first picture that loads, then none (the name alone)", () => {
    render(<BrandMark sources={[ORG_LOGO, MARK]} />);
    const img = () => document.querySelector("img");
    expect(img()?.getAttribute("src")).toBe(ORG_LOGO);
    fireEvent.error(img()!);
    expect(img()?.getAttribute("src")).toBe(MARK);
    fireEvent.error(img()!);
    expect(img()).toBeNull();
  });

  it("put in the tab the first picture that loads, else the console's own icon", async () => {
    document.head.innerHTML = '<link rel="icon" href="/console/icon.svg" type="image/svg+xml">';
    // The console's own icon is read when the module loads: load it again over this page's.
    vi.resetModules();
    const { useTabIcon: tabIcon } = await import("../src/brand");
    const loads = new Set([MARK]);
    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(value: string) {
        setTimeout(() => (loads.has(value) ? this.onload?.() : this.onerror?.()));
      }
    }
    vi.stubGlobal("Image", FakeImage);
    function Tab({ sources }: { sources: string[] }) {
      tabIcon(sources);
      return null;
    }
    const link = document.querySelector("link")!;
    const view = render(<Tab sources={["/auth/brand/logo?v=1", MARK]} />);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(link.getAttribute("href")).toBe(MARK);
    expect(link.hasAttribute("type")).toBe(false);
    view.rerender(<Tab sources={["/immagini/mancante.png"]} />);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(link.getAttribute("href")).toBe("/console/icon.svg");
    expect(link.getAttribute("type")).toBe("image/svg+xml");
    expect(typeof useTabIcon).toBe("function");
  });
});

describe("the sign-in screens", () => {
  const page = { title: "Benvenuti", text: "Accedi per configurare M-AI-A.", serviceText: "Un servizio di Esempio", logo: MARK, logoName: "M-AI-A", language: "it" };
  const look = (over: Partial<SignInLook> = {}): SignInLook => ({ name: null, subtitle: null, logo: null, logoUrl: null, accentColor: null, supportContact: null, language: "en", page, ...over });
  const show = (lang: "it" | "en", brand: SignInLook) =>
    render(
      <I18nProvider initial={lang} catalogs={CATALOGS}>
        <ThemeProvider>
          <QueryClientProvider client={new QueryClient()}>
            <SignInPreview value={{ brand, returning: false }}>
              <AuthLayout title="Step">
                <p>form</p>
              </AuthLayout>
            </SignInPreview>
          </QueryClientProvider>
        </ThemeProvider>
      </I18nProvider>,
    );

  it("show the installation's texts in their language, and the console's own in another, never both", () => {
    show("it", look());
    expect(screen.getByText("Benvenuti")).toBeTruthy();
    expect(screen.getByText("Accedi per configurare M-AI-A.")).toBeTruthy();
    expect(screen.getByText("Un servizio di Esempio")).toBeTruthy();
    cleanup();
    show("en", look());
    expect(screen.queryByText("Benvenuti")).toBeNull();
    expect(screen.queryByText("Accedi per configurare M-AI-A.")).toBeNull();
    expect(screen.queryByText("Un servizio di Esempio")).toBeNull();
    expect(screen.getByText("Manage your digital assistant")).toBeTruthy();
    // The mark's name is a name: the same in every language.
    expect(screen.getByText("M-AI-A")).toBeTruthy();
    cleanup();
    show("en", look({ page: { ...page, texts: { en: { title: "Welcome", serviceText: "A service of Example" } } } }));
    expect(screen.getByText("Welcome")).toBeTruthy();
    expect(screen.getByText("A service of Example")).toBeTruthy();
    expect(screen.getByText("Sign in to set up the assistant and follow its work.")).toBeTruthy();
  });

  it("show the service's logo as decoration, also in a language without the service line (as the classic console)", () => {
    const serviceLogo = "/immagini/servizio.png";
    show("it", look({ page: { ...page, serviceLogo } }));
    expect(document.querySelector(`img[src="${serviceLogo}"]`)?.getAttribute("alt")).toBe("");
    cleanup();
    show("en", look({ page: { ...page, serviceLogo } }));
    expect(screen.queryByText("Un servizio di Esempio")).toBeNull();
    expect(document.querySelector(`img[src="${serviceLogo}"]`)?.getAttribute("alt")).toBe("");
  });

  it("keep the installation's mark and put the organisation's own name on the card; the tab names it", () => {
    show("en", look({ name: "Comune di Esempio" }));
    expect(document.querySelector(`img[src="${MARK}"]`)).toBeTruthy();
    const card = document.querySelector("[data-organisation]");
    expect(card?.textContent).toBe("Comune di Esempio");
    expect(document.title).toBe("Step · Comune di Esempio");
    cleanup();
    // Without the installation's mark the organisation's name heads the page, once.
    show("en", look({ name: "Comune di Esempio", page: { ...page, logo: null } }));
    expect(document.querySelector("[data-organisation]")).toBeNull();
    expect(screen.getAllByText("Comune di Esempio")).toHaveLength(1);
    cleanup();
    show("en", look({ page: { ...page, logoName: null } }));
    expect(document.title).toBe("Step · M-AI-A");
  });
});
