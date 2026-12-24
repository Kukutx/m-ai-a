// @vitest-environment happy-dom
// The installation's frame in the new console (1.0.55, shell/Frame.tsx): only a frame that is on and well formed is
// drawn, each part as the classic console draws it (lib/frame.js there); <html> carries it while mounted, never after.
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { FrameBand, FrameBarLogo, FrameFooter, cleanFrame, frameVars, useFrameRoot, type Frame } from "../src/shell/Frame";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PIC = "/auth/frame/background?v=abc123";
const LOGO = "/auth/frame/band-logo?v=def456";
const LOGO2 = "/auth/frame/band-logo-2?v=ghi789";
const FOOT = "/auth/frame/footer-logo?v=jkl012";

const ON: Frame = {
  enabled: true,
  bandColor: null,
  background: PIC,
  backgroundDark: null,
  backgroundWidth: 1200,
  bandLogo: LOGO,
  bandLogoName: "Example City",
  bandLogo2: LOGO2,
  bandLogo2Name: "Example Mark",
  footerText: "A project of",
  footerLogo: FOOT,
  footerLogoName: "Example City",
  legalName: "Example Ltd",
};

describe("cleanFrame", () => {
  it("is null while the frame is off or missing", () => {
    expect(cleanFrame(null)).toBeNull();
    expect(cleanFrame(undefined)).toBeNull();
    expect(cleanFrame("on")).toBeNull();
    expect(cleanFrame({ ...ON, enabled: false })).toBeNull();
    expect(cleanFrame({ ...ON, enabled: "true" })).toBeNull();
  });

  it("keeps a well-formed frame as it is", () => {
    expect(cleanFrame({ ...ON, bandColor: " #0A6A71 " })).toEqual({ ...ON, bandColor: "#0a6a71" });
  });

  it("drops what is not of its shape: a picture from elsewhere, a colour, a width, a logo without its name, a long text", () => {
    const f = cleanFrame({
      ...ON,
      background: 'https://example.com/x.png") , url("y',
      backgroundDark: "/auth/frame/background-dark?v=1)",
      bandColor: "teal",
      backgroundWidth: 12.5,
      bandLogoName: "  ",
      footerText: "x".repeat(121),
      legalName: 7,
    });
    expect(f).toMatchObject({
      background: null,
      backgroundDark: null,
      bandColor: null,
      backgroundWidth: null,
      bandLogo: null,
      bandLogoName: null,
      bandLogo2: LOGO2,
      footerText: null,
      legalName: null,
    });
    expect(cleanFrame({ ...ON, backgroundWidth: 39 })?.backgroundWidth).toBeNull();
    expect(cleanFrame({ ...ON, backgroundWidth: 4001 })?.backgroundWidth).toBeNull();
  });
});

describe("frameVars", () => {
  it("sets the picture, its width and a band colour of the frame's own with its text colour", () => {
    expect(frameVars(ON)).toEqual({ "--cf-picture": `url("${PIC}")`, "--cf-picture-w": "1200px" });
    expect(frameVars({ ...ON, bandColor: "#0a6a71", backgroundDark: "/auth/frame/background-dark?v=2" })).toEqual({
      "--cf-band-color": "#0a6a71",
      "--cf-band-color-fg": "var(--cf-on-band)",
      "--cf-picture": `url("${PIC}")`,
      "--cf-picture-dark": 'url("/auth/frame/background-dark?v=2")',
      "--cf-picture-w": "1200px",
    });
  });
});

function Root({ frame }: { frame: Frame | null }) {
  useFrameRoot(frame);
  return null;
}

describe("useFrameRoot", () => {
  it("marks <html> while mounted with a frame, and leaves it as it was after", () => {
    const html = document.documentElement;
    const view = render(<Root frame={{ ...ON, bandColor: "#0a6a71" }} />);
    expect(html.getAttribute("data-console-frame")).toBe("app");
    expect(html.style.getPropertyValue("--cf-band-color")).toBe("#0a6a71");
    expect(html.style.getPropertyValue("--cf-picture")).toContain(PIC);
    // Turned off while the console is open: no frame, no variables.
    view.rerender(<Root frame={null} />);
    expect(html.hasAttribute("data-console-frame")).toBe(false);
    expect(html.style.getPropertyValue("--cf-band-color")).toBe("");
    expect(html.style.getPropertyValue("--cf-picture")).toBe("");
    view.rerender(<Root frame={ON} />);
    expect(html.getAttribute("data-console-frame")).toBe("app");
    // Signing out unmounts the console: the sign-in page has no frame.
    view.unmount();
    expect(html.hasAttribute("data-console-frame")).toBe(false);
    expect(html.getAttribute("style") ?? "").not.toContain("--cf-");
  });
});

const italian = (ui: ReactNode) =>
  render(
    <I18nProvider initial="it" catalogs={CATALOGS}>
      {ui}
    </I18nProvider>,
  );

describe("the band", () => {
  it("names the organisation with its mark and shows the frame's logos by their names", () => {
    italian(<FrameBand frame={ON} name="Example" subtitle="Console di amministrazione" marks={["/a.png", "/b.png"]} />);
    const band = document.querySelector("header.cf-band")!;
    expect(band.getAttribute("data-frame")).toBe("band");
    expect(band.querySelector(".cf-org-name")?.textContent).toBe("Example");
    expect(band.querySelector(".cf-org-sub")?.textContent).toBe("Console di amministrazione");
    // The mark is decorative (the name is beside it): the next picture when one does not load, then none.
    const mark = () => band.querySelector("img.cf-org-mark");
    expect(mark()?.getAttribute("src")).toBe("/a.png");
    expect(mark()?.getAttribute("alt")).toBe("");
    fireEvent.error(mark()!);
    expect(mark()?.getAttribute("src")).toBe("/b.png");
    fireEvent.error(mark()!);
    expect(mark()).toBeNull();
    expect(screen.getByAltText("Example City").getAttribute("src")).toBe(LOGO);
    expect(screen.getByAltText("Example Mark").getAttribute("src")).toBe(LOGO2);
    // A logo that does not load is left out.
    fireEvent.error(screen.getByAltText("Example Mark"));
    expect(screen.queryByAltText("Example Mark")).toBeNull();
  });

  it("has no row of logos without them", () => {
    italian(<FrameBand frame={{ ...ON, bandLogo: null, bandLogo2: null }} name="Example" subtitle="" marks={[]} />);
    expect(document.querySelector(".cf-logos")).toBeNull();
    expect(document.querySelector(".cf-org-sub")).toBeNull();
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("the footer", () => {
  it("shows the frame's text and logo, then the server's version, the legal name and Powered by, in Italian", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ status: "ok", version: "1.2.3" })));
    vi.stubGlobal("fetch", fetch);
    italian(<FrameFooter frame={ON} poweredBy="Example Maker" />);
    const foot = document.querySelector("footer.cf-foot")!;
    expect(foot.getAttribute("data-frame")).toBe("foot");
    expect(foot.querySelector(".cf-foot-main")?.textContent).toBe("A project of");
    expect(screen.getByAltText("Example City").getAttribute("src")).toBe(FOOT);
    await screen.findByText("Versione 1.2.3");
    const meta = [...foot.querySelectorAll(".cf-foot-meta > span")].map((s) => s.textContent);
    expect(meta).toEqual(["Versione 1.2.3", "© Example Ltd", "Powered by Example Maker"]);
  });

  it("leaves out each part it has no value for", async () => {
    italian(<FrameFooter frame={{ ...ON, footerText: null, footerLogo: null, legalName: null }} poweredBy={null} />);
    // The version was read once for the console (the test before): it is the only line left.
    await screen.findByText("Versione 1.2.3");
    expect(document.querySelector(".cf-foot-main")).toBeNull();
    expect([...document.querySelectorAll(".cf-foot-meta > span")].map((s) => s.textContent)).toEqual(["Versione 1.2.3"]);
  });
});

describe("the phone bar's logo", () => {
  it("is the frame's first logo, and nothing without a frame or without it", () => {
    const view = italian(<FrameBarLogo frame={ON} />);
    expect(document.querySelector("img.cf-bar-logo")?.getAttribute("alt")).toBe("Example City");
    view.unmount();
    italian(<FrameBarLogo frame={null} />);
    italian(<FrameBarLogo frame={{ ...ON, bandLogo: null }} />);
    expect(document.querySelector("img.cf-bar-logo")).toBeNull();
  });
});

