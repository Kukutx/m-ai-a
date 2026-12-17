/**
 * A snapshot of 1.0.46 (fixtures/loader-1.0.46.json) without the old names the widget no longer writes: the host's
 * data-embed-assistant and data-ea-* attributes, and each var(--ea-x, v) read before the widget's own value (v).
 */
export function withoutOldNames(snapshot: string): string {
  snapshot = snapshot.replace(/ data-(?:embed-assistant|ea-[\w-]+)=[^ \n]*/g, "");
  let out = "";
  const open: boolean[] = [];
  for (let i = 0; i < snapshot.length; i++) {
    const m = snapshot[i] === "(" && snapshot.slice(i - 3, i) === "var" ? /^\(--ea-[\w-]+, ?/.exec(snapshot.slice(i, i + 64)) : null;
    if (snapshot[i] === "(") open.push(!!m);
    if (m) {
      out = out.slice(0, -3);
      i += m[0].length - 1;
    } else if (!(snapshot[i] === ")" && open.pop())) out += snapshot[i];
  }
  return out;
}
