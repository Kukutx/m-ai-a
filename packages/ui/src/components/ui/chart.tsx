"use client"

/**
 * m-ai-a: the designer's charts (her console's spec, "Grafici"), drawn in SVG from the theme's chart colours, with
 * no charting library: a mini line in a figure's card, a ring for a share, and the trend of a period with a second
 * series and the day under the pointer or the keyboard.
 *
 * The figures they draw are always written in text next to them: the mini line and the ring are decoration for
 * assistive technology (aria-hidden); the trend is one tab stop whose arrow keys move from day to day, each day
 * announced in words (`describe`), so no day needs the pointer.
 */
import * as React from "react"
import { cn } from "../../lib/utils"

export interface Point {
  x: number
  y: number
}

/**
 * A smooth line through the points that never overshoots them (monotone cubic, Fritsch–Carlson), as the designer's
 * "curva morbida monotona": a day with no conversations is never drawn below zero.
 */
export function monotonePath(points: readonly Point[]): string {
  const n = points.length
  if (!n) return ""
  if (n === 1) return `M${points[0]!.x},${points[0]!.y}`
  const dx: number[] = []
  const slope: number[] = []
  for (let i = 0; i < n - 1; i++) {
    dx.push(points[i + 1]!.x - points[i]!.x)
    slope.push(dx[i] ? (points[i + 1]!.y - points[i]!.y) / dx[i]! : 0)
  }
  const tangent: number[] = [slope[0]!]
  for (let i = 1; i < n - 1; i++) tangent.push(slope[i - 1]! * slope[i]! <= 0 ? 0 : (slope[i - 1]! + slope[i]!) / 2)
  tangent.push(slope[n - 2]!)
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      tangent[i] = 0
      tangent[i + 1] = 0
      continue
    }
    const a = tangent[i]! / slope[i]!
    const b = tangent[i + 1]! / slope[i]!
    const h = a * a + b * b
    if (h > 9) {
      const t = 3 / Math.sqrt(h)
      tangent[i] = t * a * slope[i]!
      tangent[i + 1] = t * b * slope[i]!
    }
  }
  let d = `M${points[0]!.x},${points[0]!.y}`
  for (let i = 0; i < n - 1; i++) {
    const p = points[i]!
    const q = points[i + 1]!
    const third = dx[i]! / 3
    d += `C${p.x + third},${p.y + tangent[i]! * third} ${q.x - third},${q.y - tangent[i + 1]! * third} ${q.x},${q.y}`
  }
  return d
}

/**
 * A value axis for counts: whole steps of 1, 2 or 5 × 10ⁿ, at most five of them, up to a round top at or above
 * `max` (88 → 0, 20, 40 … 100; 3 → 0, 1, 2, 3).
 */
export function countAxis(max: number): { top: number; step: number } {
  // A value that is not a number (a field an older server leaves out) counts as none.
  const peak = Number.isFinite(max) ? Math.max(1, Math.ceil(max)) : 1
  for (let mag = 1; ; mag *= 10) {
    for (const m of [1, 2, 5]) {
      const step = m * mag
      if (Math.ceil(peak / step) <= 5) return { top: Math.ceil(peak / step) * step, step }
    }
  }
}

const scale = (values: readonly number[], w: number, h: number, pad: number, top: number) => {
  const peak = Math.max(top, ...values)
  const slot = values.length > 1 ? (w - pad * 2) / (values.length - 1) : 0
  return values.map((v, i) => ({ x: values.length > 1 ? pad + i * slot : w / 2, y: h - pad - (peak ? (v / peak) * (h - pad * 2) : 0) }))
}

/** A gradient from the line's colour at `from` opacity down to none, as the area under a line. */
function AreaFade({ id, from }: { id: string; from: number }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="currentColor" stopOpacity={from} />
        <stop offset="1" stopColor="currentColor" stopOpacity={0} />
      </linearGradient>
    </defs>
  )
}

/** The mini line's size, and the narrowest it is drawn. */
const SPARK = { w: 96, h: 38, least: 24 }

/**
 * The mini line of a figure's card (96 × 38 in her spec): the line, the area under it, a dot on the last value. Beside a
 * long number it takes the room that is left, as tall and with strokes as thick, so it never runs past the card.
 */
function Sparkline({ values, className }: { values: readonly number[]; className?: string }) {
  const id = React.useId()
  const ref = React.useRef<SVGSVGElement>(null)
  const [W, setW] = React.useState(SPARK.w)
  const drawn = values.length > 1
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => {
      const box = el.getBoundingClientRect()
      if (box.height) setW(Math.round((box.width / box.height) * SPARK.h))
    }
    read()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [drawn])
  if (!drawn) return null
  const H = SPARK.h
  const pts = scale(values, W, H, 3, 1)
  const line = monotonePath(pts)
  const last = pts[pts.length - 1]!
  return (
    <svg ref={ref} aria-hidden="true" data-slot="sparkline" viewBox={`0 0 ${Math.max(W, 1)} ${H}`} className={cn("h-9.5 w-24 min-w-0 overflow-visible text-chart-1", className)}>
      {W < SPARK.least ? null : (
        <>
          <AreaFade id={id} from={0.28} />
          <path d={`${line}L${last.x},${H}L${pts[0]!.x},${H}Z`} fill={`url(#${CSS.escape(id)})`} />
          <path d={line} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
          <circle cx={last.x} cy={last.y} r={3.6} className="fill-card" stroke="currentColor" strokeWidth={2} />
        </>
      )}
    </svg>
  )
}

/**
 * A share as a ring (48 in her spec): the track, and the share from the top, clockwise, with round ends. In the accent
 * when more is better; in the attention colour when more is worse, so a full ring never reads as a good score. The
 * track is lighter in dark mode, where the light one's step from the card would hardly show.
 */
function ProgressRing({ value, tone = "accent", className }: { value: number | null; tone?: "accent" | "attention"; className?: string }) {
  const r = 21
  const c = 2 * Math.PI * r
  const share = value === null ? 0 : Math.min(1, Math.max(0, value))
  return (
    <svg
      aria-hidden="true"
      data-slot="progress-ring"
      data-tone={tone}
      viewBox="0 0 48 48"
      className={cn("size-12 shrink-0 -rotate-90", tone === "attention" ? "text-attention" : "text-chart-1", className)}
    >
      <circle cx={24} cy={24} r={r} fill="none" className="stroke-track dark:stroke-foreground/15" strokeWidth={6} />
      {share > 0 ? <circle cx={24} cy={24} r={r} fill="none" stroke="currentColor" strokeWidth={6} strokeLinecap="round" strokeDasharray={`${share * c} ${c}`} /> : null}
    </svg>
  )
}

/** The root text size against the browser's 16 px, read again when the element's size changes. */
function useTextZoom(ref: React.RefObject<HTMLElement | null>): number {
  const [zoom, setZoom] = React.useState(1)
  React.useLayoutEffect(() => {
    const read = () => setZoom(parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1)
    read()
    const el = ref.current
    if (!el || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return zoom
}

export interface TrendSeries {
  /** The series' name, in the legend. */
  label: string
  values: readonly number[]
  /** `main`: the area in the primary chart colour; `second`: a line in the second chart colour. */
  tone: "main" | "second"
}

/**
 * The days that get a label under a trend `plotW` wide, no label wider than `labelW`, at least `air` between two:
 * always the last, and as many others as fit. The first label starts at its day and the last ends at its day, the
 * others are centred on theirs, a whole number of days apart that clears one label and its air. The first is kept
 * only when it clears the last, one between only when it clears the labels at both ends.
 */
function dayLabels(n: number, plotW: number, labelW: number, air: number): number[] {
  if (n < 2) return n === 1 ? [0] : []
  const gap = plotW / (n - 1)
  const every = Math.max(1, Math.ceil((labelW + air) / gap))
  const first = plotW >= 2 * labelW + air
  const end = 1.5 * labelW + air
  return Array.from({ length: n }, (_, i) => i).filter(
    (i) => i === n - 1 || (i === 0 ? first : i % every === 0 && i * gap >= end && (n - 1 - i) * gap >= end),
  )
}

/** The width of the widest day label `size` px tall, guessed: 0.62 of the size a character, as the count axis. */
const guessLabel = (days: readonly string[], size: number): number => Math.max(0, ...days.map((d) => d.length)) * 0.62 * size

/**
 * The width of the widest day label: measured in `ruler`, a hidden label of the chart (semibold, as the marked day's),
 * else guessed where nothing is laid out (tests).
 */
function widestLabel(days: readonly string[], ruler: SVGTextElement | null, size: number): number {
  let widest = 0
  if (ruler && typeof ruler.getComputedTextLength === "function") {
    for (const day of days) {
      ruler.textContent = day
      widest = Math.max(widest, ruler.getComputedTextLength())
    }
    ruler.textContent = ""
  }
  return widest || guessLabel(days, size)
}

/** How thick a second series is drawn, in the chart and in its mark. */
const SECOND = 2.4

/**
 * Says which series a name or a figure is by the shape it has in the chart, not by its colour alone: a filled block for
 * the area, a line as thick as the chart's for the second one. As tall as a line of its text, so it stands with the
 * first of a name that breaks, and printed too, where a browser leaves fills out. Without a `tone`, its room only.
 */
function SeriesMark({ tone }: { tone?: TrendSeries["tone"] }) {
  return (
    <span aria-hidden="true" data-slot="series-mark" className="flex h-lh w-3 shrink-0 items-center">
      {tone ? (
        <span
          className={cn("w-full [print-color-adjust:exact]", tone === "main" ? "h-2 rounded-xs bg-chart-1" : "h-(--second) rounded-full bg-chart-2")}
          style={{ "--second": `${SECOND}px` } as React.CSSProperties}
        />
      ) : null}
    </span>
  )
}

/** Where a box `boxW` wide starts: centred over `at`, kept inside a chart `W` wide (at its start when wider). */
function boxStart(at: number, boxW: number, W: number): number {
  return Math.max(0, Math.min(at - boxW / 2, W - boxW))
}

/**
 * Where the box of a marked day goes (its top left corner), so it covers none of the day's points (at `at`, heights
 * `ys`, each `r` round, with air around): beside the day's line, right of it, else left of it, clear of the count
 * axis (the plot starts at `left`); else centred on the line, in the first band between the chart's top, the points
 * and the plot's floor (`floor`) tall enough; else left of the line over the axis; else at the top, as a last resort.
 */
function boxPlace(
  at: number,
  ys: readonly number[],
  { boxW, boxH, W, left, floor, r }: { boxW: number; boxH: number; W: number; left: number; floor: number; r: number },
): { x: number; y: number } {
  const air = 6
  const reach = r + air
  if (at + reach + boxW <= W) return { x: at + reach, y: 0 }
  if (at - reach - boxW >= left) return { x: at - reach - boxW, y: 0 }
  const x = Math.max(Math.min(left, Math.max(0, W - boxW)), Math.min(at - boxW / 2, W - boxW))
  let from = 0
  for (const y of [...ys].sort((a, b) => a - b)) {
    if (y - reach - from >= boxH) return { x, y: from }
    from = Math.max(from, y + reach)
  }
  if (floor - from >= boxH) return { x, y: from }
  if (at - reach - boxW >= 0) return { x: at - reach - boxW, y: 0 }
  return { x: boxStart(at, boxW, W), y: 0 }
}

/**
 * The trend of a period (her "Andamento"): the main series as a smooth area, a second one as a line, a dashed grid
 * on round values, the first and last day and a few between under it. The day under the pointer, a tap, or the
 * arrow keys (Home, End) is marked, with its values in a box beside it (`boxPlace`) and read out (`describe`). A
 * period of one day is a dot.
 */
function TrendChart({
  series,
  days,
  describe,
  tip,
  label,
  formatCount = String,
  className,
}: {
  series: readonly TrendSeries[]
  /** One short label per value, oldest first ("9 Dec"). */
  days: readonly string[]
  /** The day in words, for the box's title and for screen readers ("14 December: 88 conversations, 8 to a person"). */
  describe: (index: number) => string
  /** What the box shows for a day: its title, a line for each series in their order, then figures the chart does not draw. */
  tip: (index: number) => { title: string; lines: readonly string[] }
  /** The chart's name, read when it takes focus; the keys are explained in it. */
  label: string
  /** A count on the axis, in the page's language ("1.000"). */
  formatCount?: (n: number) => string
  className?: string
}) {
  const wrap = React.useRef<HTMLDivElement>(null)
  const boxRef = React.useRef<HTMLDivElement>(null)
  const [width, setWidth] = React.useState(0)
  const ruler = React.useRef<SVGTextElement>(null)
  const [labelW, setLabelW] = React.useState(0)
  const [boxSize, setBoxSize] = React.useState({ w: 0, h: 0 })
  const [active, setActive] = React.useState<number | null>(null)
  const id = React.useId()
  React.useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const n = days.length
  // The geometry follows the person's text size (the labels are in rem): 1 at the browser's 16 px.
  const zoom = useTextZoom(wrap)
  const values = (v: readonly number[]) => v.map((x) => (Number.isFinite(x) ? x : 0))
  const { top: peak, step } = countAxis(Math.max(0, ...series.flatMap((s) => values(s.values))))
  const ticks = Array.from({ length: peak / step + 1 }, (_, k) => k * step)
  const H = Math.round(220 * Math.max(1, zoom * 0.85))
  // Room for the widest count on the axis (about 0.62 of the label's size a character, at 11 px a 1).
  const left = Math.ceil(Math.max(36 * zoom, (Math.max(...ticks.map((v) => formatCount(v).length)) * 0.62 * 11 + 12) * zoom))
  const bottom = Math.round(24 * zoom)
  const top = 10
  const W = Math.max(width, 120)
  const plotW = W - left - 8
  const plotH = H - top - bottom
  const x = (i: number) => left + (n > 1 ? (i / (n - 1)) * plotW : plotW / 2)
  const y = (v: number) => top + plotH - (v / peak) * plotH
  // The day labels are 2xs (11 px at the browser's 16), measured again once the web fonts are in (until then text is
  // in a fallback): as many as fit with the widest of them, 12 px apart at least.
  React.useLayoutEffect(() => {
    const measure = () => setLabelW(widestLabel(days, ruler.current, 11 * zoom))
    measure()
    let live = true
    void document.fonts?.ready.then(() => live && measure())
    return () => {
      live = false
    }
  }, [days, zoom])
  const shown = dayLabels(n, plotW, labelW || guessLabel(days, 11 * zoom), 12 * zoom)

  const pick = (clientX: number) => {
    const el = wrap.current
    if (!el || !n) return
    const at = clientX - el.getBoundingClientRect().left
    setActive(Math.min(n - 1, Math.max(0, Math.round(((at - left) / plotW) * (n - 1)))))
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (!n) return
    const now = active ?? n - 1
    const to = { ArrowRight: now + 1, ArrowLeft: now - 1, Home: 0, End: n - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    setActive(Math.min(n - 1, Math.max(0, to)))
  }
  const box = active !== null ? tip(active) : null
  // The box's own size (its words, at the person's text size) keeps it inside the chart and off the day's points.
  React.useLayoutEffect(() => {
    const w = boxRef.current?.offsetWidth ?? 0
    const h = boxRef.current?.offsetHeight ?? 0
    setBoxSize((s) => (s.w === w && s.h === h ? s : { w, h }))
  }, [active, W, zoom])
  const place =
    active !== null
      ? boxPlace(
          x(active),
          series.map((s) => y(values(s.values)[active] ?? 0)),
          { boxW: boxSize.w, boxH: boxSize.h, W, left, floor: y(0), r: 8 },
        )
      : null

  return (
    <div data-slot="trend-chart" className={cn("relative w-full", className)}>
      <div
        ref={wrap}
        role="group"
        aria-roledescription="chart"
        aria-label={label}
        aria-describedby={`${id}-now`}
        tabIndex={0}
        className="relative touch-pan-y rounded-md outline-none focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50"
        onPointerMove={(e) => e.pointerType === "mouse" && pick(e.clientX)}
        onPointerDown={(e) => pick(e.clientX)}
        onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
        onFocus={() => n && setActive((a) => a ?? n - 1)}
        onBlur={() => setActive(null)}
        onKeyDown={onKey}
      >
        <svg aria-hidden="true" width={W} height={H} className="block max-w-full overflow-visible text-chart-1">
          <AreaFade id={`${id}-area`} from={0.32} />
          {/* Measures the day labels (widestLabel): written and read in a layout effect, never seen. */}
          <text ref={ruler} className="invisible text-2xs font-semibold" />
          {ticks.map((t) => (
            <g key={t}>
              <line x1={left} x2={W - 8} y1={y(t)} y2={y(t)} className="stroke-chart-grid" strokeDasharray="4 4" />
              <text x={left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-2xs tabular-nums">
                {formatCount(t)}
              </text>
            </g>
          ))}
          {shown.map((i) => (
            <text key={i} x={x(i)} y={H - 4} textAnchor={n === 1 ? "middle" : i === 0 ? "start" : i === n - 1 ? "end" : "middle"} className={cn("fill-muted-foreground text-2xs", active === i && "fill-heading font-semibold")}>
              {days[i]}
            </text>
          ))}
          {series.map((s) => {
            const pts = values(s.values).map((v, i) => ({ x: x(i), y: y(v) }))
            const line = monotonePath(pts)
            if (!pts.length) return null
            // One day has no line to draw: its value is a dot.
            if (pts.length === 1)
              return <circle key={s.label} cx={pts[0]!.x} cy={pts[0]!.y} r={4} className={s.tone === "main" ? "fill-chart-1" : "fill-chart-2"} />
            return s.tone === "main" ? (
              <g key={s.label}>
                <path d={`${line}L${pts[pts.length - 1]!.x},${y(0)}L${pts[0]!.x},${y(0)}Z`} fill={`url(#${CSS.escape(`${id}-area`)})`} />
                <path d={line} fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
              </g>
            ) : (
              <path key={s.label} d={line} fill="none" className="stroke-chart-2" strokeWidth={SECOND} strokeLinecap="round" strokeLinejoin="round" />
            )
          })}
          {active !== null ? (
            <g>
              <line x1={x(active)} x2={x(active)} y1={top} y2={y(0)} className="stroke-muted-foreground" strokeDasharray="3 3" />
              {series.map((s) => (
                <circle
                  key={s.label}
                  cx={x(active)}
                  cy={y(values(s.values)[active] ?? 0)}
                  r={6}
                  strokeWidth={2.5}
                  className={cn("fill-card", s.tone === "main" ? "stroke-chart-1" : "stroke-chart-2")}
                />
              ))}
            </g>
          ) : null}
        </svg>
        {box ? (
          <div
            ref={boxRef}
            data-slot="trend-tip"
            aria-hidden="true"
            className="pointer-events-none absolute top-(--top) left-(--at) z-10 w-max max-w-full rounded-lg float-surface px-2.5 py-2 text-xs"
            style={{ "--at": `${place?.x ?? 0}px`, "--top": `${place?.y ?? 0}px` } as React.CSSProperties}
          >
            <div className="font-semibold">{box.title}</div>
            {/* A figure the chart does not draw has the room of a mark only. */}
            {box.lines.map((l, i) => (
              <div key={i} className="flex items-start gap-1.5">
                <SeriesMark tone={series[i]?.tone} />
                {l}
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <p id={`${id}-now`} className="sr-only" aria-live="polite">
        {active !== null ? describe(active) : ""}
      </p>
    </div>
  )
}

/** The legend of a trend: each series' mark and name. In a card's header it has the whole width, under the title and what stands beside it. */
function TrendLegend({ series, className }: { series: readonly Pick<TrendSeries, "label" | "tone">[]; className?: string }) {
  return (
    <ul data-slot="trend-legend" className={cn("col-span-full flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground", className)}>
      {series.map((s) => (
        // A word longer than its line (a small phone with a very large text) breaks, instead of leaving the card.
        <li key={s.label} className="flex items-start gap-2 wrap-anywhere">
          <SeriesMark tone={s.tone} />
          {s.label}
        </li>
      ))}
    </ul>
  )
}

export { Sparkline, ProgressRing, TrendChart, TrendLegend, dayLabels, boxStart, boxPlace }
