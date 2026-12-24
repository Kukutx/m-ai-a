import fs from "node:fs";
const f = "apps/server/static/admin/lib/live.js";
const s = fs.readFileSync(f, "utf8");
const a = `for (const type of ["pointerup", "pointercancel"]) document`;
if (s.split(a).length !== 2) throw new Error("not applied");
fs.writeFileSync(f, s.replace(a, () => `/** A finger taken for gone that is lifted after all: what it was on may have moved, so it presses nothing. */
const nothing = (e) => (e.preventDefault(), e.stopImmediatePropagation());
document.addEventListener("pointerup", (e) => {
  if (e.pointerType !== "touch" || Date.now() < fingerUntil) return;
  document.addEventListener("click", nothing, { capture: true, once: true });
  setTimeout(() => document.removeEventListener("click", nothing, true), 400);
}, true);
${a}`));
