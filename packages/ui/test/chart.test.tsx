// @vitest-environment happy-dom
// The charts: a round count axis, a smooth line that never dips below its points, decoration hidden from screen
// readers, and a trend whose days are reached and read with the keyboard.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { boxStart, countAxis, dayLabels, monotonePath, ProgressRing, Sparkline, TrendChart } from "../src/components/ui/chart";

afterEach(cleanup);

describe("count axis", () => {
  it("rounds up to whole steps of 1, 2 or 5 × 10ⁿ, at most five", () => {
    expect(countAxis(0)).toEqual({ top: 1, step: 1 });
    expect(countAxis(3)).toEqual({ top: 3, step: 1 });
    expect(countAxis(7)).toEqual({ top: 8, step: 2 });
    expect(countAxis(88)).toEqual({ top: 100, step: 20 });
    expect(countAxis(1234)).toEqual({ top: 1500, step: 500 });
    // A value that is not a number (a field an older server leaves out) counts as none, and never hangs the page.
    expect(countAxis(Number.NaN)).toEqual({ top: 1, step: 1 });
    expect(countAxis(Number.POSITIVE_INFINITY)).toEqual({ top: 1, step: 1 });
  });
});

describe("day labels", () => {
  it("keeps the first and the last, and never puts two closer than a slot", () => {
    // 14 days on a laptop: the 13th day sits 43 px from the last, whose label ends at its day; it is left out.
    expect(dayLabels(14, 560, 64)).toEqual([0, 2, 4, 6, 8, 10, 13]);
    expect(dayLabels(0, 560, 64)).toEqual([]);
    expect(dayLabels(1, 560, 64)).toEqual([0]);
    expect(dayLabels(2, 60, 64)).toEqual([0, 1]);
    for (const n of [3, 7, 14, 30, 31, 90, 91])
      for (const w of [180, 260, 330, 560, 900, 1200])
        for (const slot of [64, 80]) {
          const shown = dayLabels(n, w, slot);
          expect(shown[0]).toBe(0);
          expect(shown.at(-1)).toBe(n - 1);
          for (let k = 1; k < shown.length - 1; k++) {
            expect(((shown[k]! - shown[k - 1]!) * w) / (n - 1)).toBeGreaterThanOrEqual(slot);
            expect(((shown.at(-1)! - shown[k]!) * w) / (n - 1)).toBeGreaterThanOrEqual(slot);
          }
        }
  });
});

describe("day box", () => {
  it("stays inside the chart, centred over its day where there is room", () => {
    expect(boxStart(150, 100, 300)).toBe(100);
    // The last day of a phone's chart, with the text at 125 %: the box ends at the chart's edge.
    expect(boxStart(240, 190, 245)).toBe(55);
    expect(boxStart(10, 100, 300)).toBe(0);
    // Wider than the chart: it starts at the chart's start (it wraps its words there).
    expect(boxStart(100, 400, 300)).toBe(0);
  });
});

describe("monotone line", () => {
  /** The curve's y at many points between each pair of points. */
  const sampled = (d: string) => {
    const nums = [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
    const [x0, y0, ...rest] = nums;
    const ys: number[] = [];
    let p = [x0!, y0!];
    for (let i = 0; i < rest.length; i += 6) {
      const [c1x, c1y, c2x, c2y, qx, qy] = rest.slice(i, i + 6) as [number, number, number, number, number, number];
      void c1x, c2x;
      for (let k = 0; k <= 20; k++) {
        const t = k / 20;
        const u = 1 - t;
        ys.push(u * u * u * p[1]! + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * qy);
      }
      p = [qx, qy];
    }
    return ys;
  };

  it("passes through every point and never goes beyond the values around it", () => {
    // y grows downwards on screen: 100 is the zero line. A day with nothing between two busy days stays at zero.
    const points = [
      { x: 0, y: 40 },
      { x: 10, y: 100 },
      { x: 20, y: 100 },
      { x: 30, y: 20 },
    ];
    const d = monotonePath(points);
    expect(d.startsWith("M0,40")).toBe(true);
    expect(d.endsWith("30,20")).toBe(true);
    const ys = sampled(d);
    expect(Math.max(...ys)).toBeLessThanOrEqual(100 + 1e-9);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(20 - 1e-9);
  });

  it("draws nothing for no points, and a dot for one", () => {
    expect(monotonePath([])).toBe("");
    expect(monotonePath([{ x: 5, y: 6 }])).toBe("M5,6");
  });
});

describe("decoration", () => {
  it("hides the mini line and the ring from screen readers", () => {
    const { container } = render(
      <>
        <Sparkline values={[1, 4, 2]} />
        <ProgressRing value={0.75} />
      </>,
    );
    const svgs = container.querySelectorAll("svg");
    expect(svgs).toHaveLength(2);
    for (const svg of svgs) expect(svg.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("trend", () => {
  it("draws a period with no days or with values missing, and reads no day that is not there", async () => {
    const asked: number[] = [];
    const { unmount } = render(
      <TrendChart label="Empty" series={[{ label: "Conversations", values: [], tone: "main" }]} days={[]} describe={(i) => (asked.push(i), "")} tip={(i) => (asked.push(i), { title: "", lines: [] })} />,
    );
    const chart = screen.getByRole("group", { name: "Empty" });
    await act(async () => chart.focus());
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    expect(asked).toEqual([]);
    unmount();
    render(<TrendChart label="Gaps" series={[{ label: "Conversations", values: [3, Number.NaN, undefined as unknown as number], tone: "main" }]} days={["1", "2", "3"]} describe={() => ""} tip={() => ({ title: "", lines: [] })} />);
    expect(screen.getByRole("group", { name: "Gaps" }).querySelector("path")!.getAttribute("d")).not.toContain("NaN");
  });

  it("is one tab stop whose arrow keys, Home and End read the days", async () => {
    const days = ["1 Dec", "2 Dec", "3 Dec"];
    const values = [5, 0, 12];
    render(
      <TrendChart
        label="Conversations per day. Use the arrow keys to read each day."
        series={[{ label: "Conversations", values, tone: "main" }]}
        days={days}
        describe={(i) => `${days[i]}: ${values[i]} conversations`}
        tip={(i) => ({ title: days[i]!, lines: [`${values[i]} conversations`] })}
        formatCount={(n) => `#${n}`}
      />,
    );
    const chart = screen.getByRole("group", { name: "Conversations per day. Use the arrow keys to read each day." });
    expect(chart.getAttribute("tabindex")).toBe("0");
    const said = () => document.getElementById(chart.getAttribute("aria-describedby")!)!.textContent;
    expect(said()).toBe("");
    await act(async () => chart.focus());
    expect(said()).toBe("3 Dec: 12 conversations");
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    expect(said()).toBe("2 Dec: 0 conversations");
    fireEvent.keyDown(chart, { key: "Home" });
    expect(said()).toBe("1 Dec: 5 conversations");
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    expect(said()).toBe("1 Dec: 5 conversations");
    fireEvent.keyDown(chart, { key: "End" });
    expect(said()).toBe("3 Dec: 12 conversations");
    // The axis counts come in the page's format.
    expect(chart.querySelector("svg")!.textContent).toContain("#15");
    await act(async () => chart.blur());
    expect(said()).toBe("");
  });
});
