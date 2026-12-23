/** The guides' files by a short name, one letter each language, for the help's own lists (pages.ts, tasks.ts, starters.ts). */
export const FILES: Readonly<Record<string, string>> = {
  A: "guida-amministratori", O: "guida-operatori", T: "problemi-e-soluzioni", I: "per-iniziare", S: "integrazione-sito",
  a: "admin-guide", o: "operator-guide", t: "troubleshooting", i: "getting-started", s: "website-integration",
};

/** Parts written short (`A#widget`), as `<file>#<anchor>`. */
export const refs = (list: string): string[] => list.split(" ").filter(Boolean).map((ref) => FILES[ref[0]!]! + ref.slice(1));
