// @vitest-environment node
// Server rendering (Next.js App Router, Remix, renderToString): no window, no document.
import { version } from "react";
import { version as domVersion } from "react-dom";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MAiA, useMAiA } from "../src/index.js";

describe("on the server", () => {
  it("runs with the React this project names (react-18/ runs these tests with React 18)", () => {
    expect(version.split(".")[0]).toBe(process.env.EXPECT_REACT ?? "19");
    expect(domVersion).toBe(version);
  });

  it("imports and renders without window: the inline box, nothing for the floating button", () => {
    expect(typeof window).toBe("undefined");
    expect(typeof document).toBe("undefined");
    const html = renderToString(<MAiA server="https://assistant.example.com" widget="wgt_1" inline className="assistant" style={{ height: 480 }} />);
    expect(html).toBe('<div class="assistant" style="height:480px"></div>');
    expect(renderToString(<MAiA server="https://assistant.example.com" widget="wgt_1" id="help" inline />)).toBe('<div id="help"></div>');
    expect(renderToString(<MAiA server="https://assistant.example.com" widget="wgt_1" />)).toBe("");
  });

  it("useMAiA() in a server render: calls do nothing and keep nothing (nothing is shared between requests)", async () => {
    let seen: ReturnType<typeof useMAiA> | undefined;
    function Panel() {
      const maia = useMAiA();
      seen = maia;
      maia.setContext({ attributes: { page: "x" } });
      maia.registerTool({ name: "t", description: "d", handler: () => 1 })();
      maia.on("open", () => {})();
      maia.open();
      return null;
    }
    expect(renderToString(<Panel />)).toBe("");
    await expect(seen!.search("x")).rejects.toThrow("browser only");
  });
});
