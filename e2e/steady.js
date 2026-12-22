// What moves on a page over time: a still picture never shows a layout that jumps back and forth on every frame (a
// ResizeObserver that shows a button, the button narrows the line, the line wraps, the button goes, …).

/**
 * Runs in the page (page.evaluate(record, [settle, frames, ms])): skips `settle` frames, then reads on every frame the
 * box of every element on screen, for `frames` frames and at least `ms` milliseconds. Gives what changed: each element
 * with the boxes it had in turn («» off screen, hidden or gone), in how many frames it changed, and whether it came back
 * to a box it had already left.
 *
 * Told apart, not tolerated: an element under an animation or a transition that moves boxes (getAnimations: a drawer
 * that slides in, a toast) is followed but not counted while it runs, nor what is inside it; what is around it still is.
 * An element drawn again in the same place (a list refreshed) has not moved. Boxes are read to a tenth of a pixel.
 */
export const record = ([settle, frames, ms]) =>
  new Promise((done) => {
    const MOVES = /^(transform|translate|rotate|scale|width|height|min|max|inset|top|left|right|bottom|margin|padding|gap|fontSize|lineHeight|flex)/;
    const tenth = (v) => Math.round(v * 10) / 10;
    const boxOf = (el) => {
      const r = el.getBoundingClientRect();
      const on = r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight && el.checkVisibility({ visibilityProperty: true });
      return on ? `${tenth(r.x)},${tenth(r.y)} ${tenth(r.width)}×${tenth(r.height)}` : "";
    };
    const nameOf = (el) => {
      const own = (e) => e.tagName.toLowerCase() + (e.id ? `#${e.id}` : "") + [...e.classList].slice(0, 3).map((c) => `.${c}`).join("");
      const text = el.textContent.replace(/\s+/g, " ").trim().slice(0, 40);
      return `${el.parentElement ? `${own(el.parentElement)} > ` : ""}${own(el)}${text ? ` «${text}»` : ""}`;
    };
    const kindOf = (el) => `${el.tagName}.${el.getAttribute("class") ?? ""}`;
    const animated = () =>
      document
        .getAnimations()
        .filter((a) => a.playState === "running" && a.effect?.target && !a.effect.pseudoElement && a.effect.getKeyframes().some((k) => Object.keys(k).some((p) => MOVES.test(p))))
        .map((a) => a.effect.target);

    /** Each element: its box now, and once it changed the boxes it had, the frames and whether one came back. */
    const trail = new Map();
    const log = (el, t, box, n) => {
      t.had ??= new Set([t.box]);
      t.boxes ??= [t.box];
      t.at = (t.at ?? 0) + 1;
      if (t.had.has(box)) t.back = true;
      t.had.add(box);
      if (t.boxes.length < 6) t.boxes.push(box);
      t.kind = kindOf(el);
      t.box = box;
      moved.add(n);
    };
    const moved = new Set();
    let before = [];
    let n = -settle;
    let start = 0;
    let loops = 0;
    // Chrome says so when an observer's work is left for the next frame: on every frame, it is the loop itself.
    const onError = (e) => /ResizeObserver loop/.test(e.message) && loops++;
    addEventListener("error", onError);

    const tick = () => {
      if (n++ < 0) return requestAnimationFrame(tick);
      const running = animated();
      const free = [...running, ...before];
      before = running;
      const fresh = [];
      for (const el of document.querySelectorAll("body *:not(svg *)")) {
        const box = boxOf(el);
        const t = trail.get(el);
        if (!t) fresh.push([el, box]);
        else if (box !== t.box) {
          if (free.some((a) => a.contains(el))) t.box = box;
          else log(el, t, box, n);
        }
      }
      if (n === 1) {
        start = performance.now();
        loops = 0;
        for (const [el, box] of fresh) trail.set(el, { box });
      } else {
        const gone = [...trail].filter(([el, t]) => t.box && !el.isConnected);
        for (const [el, box] of fresh) {
          const at = box ? gone.findIndex(([old, t]) => t.box === box && kindOf(old) === kindOf(el)) : -1;
          if (at >= 0) {
            const [[old, t]] = gone.splice(at, 1);
            trail.delete(old);
            trail.set(el, t);
          } else {
            const t = { box: "" };
            trail.set(el, t);
            if (box && !free.some((a) => a.contains(el))) log(el, t, box, n);
            else t.box = box;
          }
        }
        for (const [el, t] of gone) if (!free.some((a) => a === el || a.contains(el))) log(el, t, "", n);
          else t.box = "";
      }
      if (n < frames + 1 || performance.now() - start < ms) return requestAnimationFrame(tick);
      removeEventListener("error", onError);
      const changed = [...trail].filter(([, t]) => t.at);
      // First what comes and goes (more often the cause than what it pushes), then what changed most.
      changed.sort(([, a], [, b]) => Number(b.had.has("")) - Number(a.had.has("")) || b.at - a.at);
      done({
        frames: n - 1,
        ms: Math.round(performance.now() - start),
        moved: moved.size,
        observerLoops: loops,
        changed: changed.map(([el, t]) => ({ what: nameOf(el), times: t.at, back: !!t.back, boxes: t.boxes })),
      });
    };
    requestAnimationFrame(tick);
  });

/** What of a recording is a loop: changed in more than two frames, or back to a box it had already left. */
export const looping = (r) => r.changed.filter((c) => c.times > 2 || c.back);

/** Waits until nothing on the page has changed for ten frames (the fonts, a late answer), at most about `tries` × 0.2 s. */
export async function settle(page, tries = 20) {
  await page.evaluate(() => document.fonts.ready.then(() => null));
  for (let i = 0; i < tries; i++) if (!(await page.evaluate(record, [0, 10, 0])).changed.length) return true;
  return false;
}

/** One element's movement, as a line of the failure message. */
export const said = (c) => `${c.what}: ${c.boxes.map((b) => b || "(not shown)").join(" → ")}${c.times > c.boxes.length - 1 ? " …" : ""} (${c.times} ×)`;
