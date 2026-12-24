// @vitest-environment happy-dom
/**
 * The widget editor's preview frames a picture on another site (1.0.55, lib/previewPicture.js): which addresses it
 * frames, and the frame's address, sandbox and size. The preview's choice between the picture, the frame and the
 * picture frame in the real console: e2e/theme-images.spec.js.
 */
import { beforeAll, describe, expect, it } from "vitest";

type Frame = { size?: number; width?: string; height?: string; radius?: string; bg?: string };
let lib: {
  PICTURE_MAX: number;
  otherSiteImage: (raw: string, origin?: string) => string | null;
  pictureFrame: (src: string, caption: string, slot?: Frame) => HTMLIFrameElement;
};

beforeAll(async () => {
  lib = await import("../static/admin/lib/previewPicture.js");
});

const CONSOLE = "https://console.example.com";

describe("the pictures the preview frames", () => {
  it("frames a whole https address on another site, without a username or password, at most 2048 characters", () => {
    expect(lib.otherSiteImage(" https://images.example.test/mark.svg ", CONSOLE, true)).toBe("https://images.example.test/mark.svg");
    expect(lib.otherSiteImage("https://IMAGES.example.test/a b.png", CONSOLE, true)).toBe("https://images.example.test/a%20b.png");
    for (const raw of [
      "",
      "https://console.example.com/admin/icon.svg",
      "http://images.example.test/mark.svg",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "/admin/icon.svg",
      "mark.svg",
      "https://user:secret@images.example.test/mark.svg",
      "https://user@images.example.test/mark.svg",
      `https://images.example.test/${"a".repeat(2048)}`,
      // 728 characters typed, about 4,228 once percent-encoded.
      `https://images.example.test/${"é".repeat(700)}`,
    ])
      expect(lib.otherSiteImage(raw, CONSOLE, true), raw).toBeNull();
    const longest = `https://images.example.test/${"a".repeat(lib.PICTURE_MAX - "https://images.example.test/".length)}`;
    expect(lib.otherSiteImage(longest, CONSOLE, true)).toBe(longest);
  });

  it("frames nothing in a console that is not a secure context, which gets no Fetch Metadata (plain http on a host name)", () => {
    expect(lib.otherSiteImage("https://images.example.test/mark.svg", "http://assistant.intranet:8787", false)).toBeNull();
    // By default, as the page is: a secure context or not.
    Object.defineProperty(globalThis, "isSecureContext", { value: false, configurable: true });
    expect(lib.otherSiteImage("https://images.example.test/mark.svg", CONSOLE)).toBeNull();
    Object.defineProperty(globalThis, "isSecureContext", { value: true, configurable: true });
    expect(lib.otherSiteImage("https://images.example.test/mark.svg", CONSOLE)).toBe("https://images.example.test/mark.svg");
  });

  it("draws it in a sandboxed frame of /admin/preview-picture, the size of its slot", () => {
    const frame = lib.pictureFrame("https://images.example.test/mark.svg?x=1&y=2", "Header image", { size: 28, radius: "50%", bg: "#17181b" });
    expect(frame.tagName).toBe("IFRAME");
    const src = frame.getAttribute("src")!;
    expect(src.startsWith("preview-picture?")).toBe(true);
    const q = new URLSearchParams(src.slice(src.indexOf("?") + 1));
    expect(Object.fromEntries(q)).toEqual({ src: "https://images.example.test/mark.svg?x=1&y=2", caption: "Header image", bg: "#17181b" });
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame.getAttribute("loading")).toBe("lazy");
    expect(frame.title).toBe("Header image");
    expect(frame.style.width).toBe("28px");
    expect(frame.style.height).toBe("28px");
    expect(frame.style.borderRadius).toBe("50%");
    // A square of a length (the button's size), or as wide as its slot at a height of its own (the welcome page's picture).
    const button = lib.pictureFrame("https://images.example.test/m.svg", "Icon", { width: "64px" });
    expect([button.style.width, button.style.height]).toEqual(["64px", "64px"]);
    const welcome = lib.pictureFrame("https://images.example.test/m.svg", "Picture", { width: "100%", height: "48px" });
    expect([welcome.style.width, welcome.style.height]).toEqual(["100%", "48px"]);
    // A colour that is not one is left out (the server would refuse it), and the caption is capped as the server caps it.
    const odd = lib.pictureFrame("https://images.example.test/m.svg", "x".repeat(300), { size: 30, bg: "var(--wl-accent)" });
    const oq = new URLSearchParams(odd.getAttribute("src")!.split("?")[1]);
    expect(oq.has("bg")).toBe(false);
    expect(oq.get("caption")).toHaveLength(200);
  });
});
