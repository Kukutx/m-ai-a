// @vitest-environment happy-dom
// The charts: a round count axis, a smooth line that never dips below its points, decoration hidden from screen
// readers, and a trend whose days are reached and read with the keyboard.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { boxPlace, boxStart, countAxis, dayLabels, monotonePath, ProgressRing, Sparkline, TrendChart, TrendLegend } from "../src/components/ui/chart";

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
  /** Where each label lies, every one as wide as the widest: the first starts at its day, the last ends at its day,
   *  the others are centred. */
  const spans = (n: number, w: number, labelW: number, air: number) =>
    dayLabels(n, w, labelW, air).map((i) => {
      const at = n > 1 ? (i * w) / (n - 1) : w / 2;
      return n > 1 && i === 0 ? [at, at + labelW] : n > 1 && i === n - 1 ? [at - labelW, at] : [at - labelW / 2, at + labelW / 2];
    });

  it("keeps the last, the first where the two ends do not touch, and the ones between where they clear both", () => {
    // 14 days on a laptop, labels 41 px ("14 Dec"), 12 apart: every second day; the 12th is too near the last.
    expect(dayLabels(14, 560, 41, 12)).toEqual([0, 2, 4, 6, 8, 10, 13]);
    expect(dayLabels(0, 560, 41, 12)).toEqual([]);
    expect(dayLabels(1, 560, 41, 12)).toEqual([0]);
    // Two days 60 px apart: their labels would overlap, so only the last is named.
    expect(dayLabels(2, 60, 41, 12)).toEqual([1]);
    expect(dayLabels(2, 120, 41, 12)).toEqual([0, 1]);
    // Wider labels (a longer month, larger text): fewer of them.
    expect(dayLabels(14, 560, 80, 12)).toEqual([0, 6, 9, 13]);
  });

  it("never lets two labels come nearer than their air, however wide the labels are", () => {
    const near: string[] = [];
    for (const [labelW, air] of [[30, 8], [41, 12], [64, 12], [90, 16], [150, 12]] as const)
      for (let n = 2; n <= 91; n++)
        for (let w = 30; w <= 1200; w += 7) {
          const shown = dayLabels(n, w, labelW, air);
          if (shown.at(-1) !== n - 1) near.push(`n=${n} w=${w}: no last`);
          if (w >= 2 * labelW + air && shown[0] !== 0) near.push(`n=${n} w=${w}: no first`);
          const at = spans(n, w, labelW, air);
          for (let k = 1; k < at.length; k++)
            if (at[k]![0]! < at[k - 1]![1]! + air - 1e-6) near.push(`n=${n} w=${w} label ${labelW}: ${shown[k - 1]} and ${shown[k]}`);
        }
    expect(near.slice(0, 5)).toEqual([]);
  });
});

describe("day box", () => {
  /** Whether a box at `p`, `w` by `h`, comes within `r` of the point (cx, cy). */
  const covers = (p: { x: number; y: number }, w: number, h: number, cx: number, cy: number, r: number) => {
    const dx = Math.max(p.x - cx, 0, cx - (p.x + w));
    const dy = Math.max(p.y - cy, 0, cy - (p.y + h));
    return dx * dx + dy * dy < r * r;
  };
  const chart = { W: 330, left: 40, floor: 196, r: 8 };

  it("goes beside the day's line, right of it where there is room, else left of it, off the count axis", () => {
    expect(boxPlace(100, [12, 180], { ...chart, boxW: 120, boxH: 70 })).toEqual({ x: 114, y: 0 });
    expect(boxPlace(300, [12, 180], { ...chart, boxW: 120, boxH: 70 })).toEqual({ x: 166, y: 0 });
    // Left of the line it would cover the counts on the axis: it goes over or under the points instead.
    expect(boxPlace(180, [12, 180], { ...chart, boxW: 150, boxH: 70 })).toEqual({ x: 105, y: 26 });
  });

  it("on a phone with large text, where it fits beside neither, goes over or under the day's points", () => {
    // The peak day: the main count at the top, the second near the floor; the box goes between them.
    expect(boxPlace(185, [12, 180], { ...chart, boxW: 200, boxH: 76 })).toEqual({ x: 85, y: 26 });
    // Both low: above them, at the top.
    expect(boxPlace(185, [150, 180], { ...chart, boxW: 200, boxH: 76 })).toEqual({ x: 85, y: 0 });
    // Both high: under them.
    expect(boxPlace(185, [12, 20], { ...chart, boxW: 200, boxH: 76 })).toEqual({ x: 85, y: 34 });
  });

  it("never covers a marked point, and stays inside the chart, wherever it can", () => {
    let placed = 0;
    for (const W of [240, 330, 560, 900])
      for (let at = 40; at <= W - 8; at += 13)
        for (const ys of [[12], [12, 180], [100, 104], [20, 100, 190], [196, 196]])
          for (const [boxW, boxH] of [[120, 60], [200, 76], [230, 90]] as const) {
            const opts = { ...chart, W, boxW, boxH };
            const p = boxPlace(at, ys, opts);
            expect(p.x).toBeGreaterThanOrEqual(0);
            expect(p.x + boxW).toBeLessThanOrEqual(W);
            expect(p.y).toBeGreaterThanOrEqual(0);
            // Covering a point is the last resort only: no band and no side had room.
            if (ys.some((cy) => covers(p, boxW, boxH, at, cy, chart.r))) {
              expect(at + 14 + boxW).toBeGreaterThan(W);
              expect(at - 14 - boxW).toBeLessThan(0);
              expect(p).toEqual({ x: boxStart(at, boxW, W), y: 0 });
            } else placed++;
          }
    expect(placed).toBeGreaterThan(0);
  });
});

describe("day box, centred", () => {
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

  it("draws a share where more is worse in the attention colour, any other in the accent", () => {
    const { container } = render(
      <>
        <ProgressRing value={0.4} />
        <ProgressRing value={0.4} tone="attention" />
      </>,
    );
    const [good, bad] = [...container.querySelectorAll("svg")];
    expect([good!.dataset.tone, bad!.dataset.tone]).toEqual(["accent", "attention"]);
    expect(good!.classList.contains("text-chart-1")).toBe(true);
    expect(bad!.classList.contains("text-attention")).toBe(true);
    expect(bad!.classList.contains("text-chart-1")).toBe(false);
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

  it("shows a period of one day as a dot for each series, under its centred day", () => {
    render(
      <TrendChart
        label="One day"
        series={[
          { label: "Conversations", values: [4], tone: "main" },
          { label: "To a person", values: [1], tone: "second" },
        ]}
        days={["16 Dec"]}
        describe={() => ""}
        tip={() => ({ title: "", lines: [] })}
      />,
    );
    const svg = screen.getByRole("group", { name: "One day" }).querySelector("svg")!;
    const dots = svg.querySelectorAll("circle");
    // By these names a contrast theme draws the first full and the second hollow (styles.css).
    expect([...dots].map((dot) => dot.getAttribute("class"))).toEqual(["fill-chart-1", "fill-chart-2"]);
    expect(dots[0]!.getAttribute("cx")).toBe(dots[1]!.getAttribute("cx"));
    expect(Number(dots[0]!.getAttribute("cy"))).toBeLessThan(Number(dots[1]!.getAttribute("cy")));
    const day = [...svg.querySelectorAll("text")].find((t) => t.textContent === "16 Dec")!;
    expect(day.getAttribute("text-anchor")).toBe("middle");
    expect(day.getAttribute("x")).toBe(dots[0]!.getAttribute("cx"));
  });

  it("marks a figure of the day's box as the line it is, as the legend does, and one the chart does not draw not at all", async () => {
    const series = [
      { label: "Conversations", values: [5, 8], tone: "main" as const },
      { label: "Handed over", values: [1, 2], tone: "second" as const },
    ];
    render(
      <>
        <TrendLegend series={series} />
        <TrendChart label="Two lines" series={series} days={["1 Dec", "2 Dec"]} describe={() => ""} tip={() => ({ title: "2 Dec", lines: ["Conversations: 8", "Handed over: 2", "Resolved: 4"] })} />
      </>,
    );
    const chart = screen.getByRole("group", { name: "Two lines" });
    await act(async () => chart.focus());
    // The area's mark is a block, the line's a line: told apart without their colours.
    const mark = (row: Element) => {
      const drawn = row.querySelector('[data-slot="series-mark"]')!.firstElementChild;
      return drawn && [...drawn.classList].filter((c) => /^(bg|h)-/.test(c)).join(" ");
    };
    const rows = [...chart.querySelectorAll('[data-slot="trend-tip"] > div')].slice(1);
    expect(rows.map((row) => [row.textContent, mark(row)])).toEqual([
      ["Conversations: 8", "h-2.5 bg-chart-1"],
      ["Handed over: 2", "h-(--second) bg-chart-2"],
      ["Resolved: 4", null],
    ]);
    expect([...document.querySelectorAll('[data-slot="trend-legend"] li')].map(mark)).toEqual(["h-2.5 bg-chart-1", "h-(--second) bg-chart-2"]);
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
