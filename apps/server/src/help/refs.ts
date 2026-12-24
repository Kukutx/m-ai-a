/** The guides' files by a short name, one letter each language, for the help's own lists (pages.ts, tasks.ts, parts.ts, starters.ts). */
export const FILES: Readonly<Record<string, string>> = {
  A: "guida-amministratori", O: "guida-operatori", T: "problemi-e-soluzioni", I: "per-iniziare", S: "integrazione-sito", P: "privacy-e-dati", N: "modelli-notifica-incidenti", F: "console-del-fornitore",
  a: "admin-guide", o: "operator-guide", t: "troubleshooting", i: "getting-started", s: "website-integration", p: "privacy-and-data", f: "provider-console",
};

/** Parts written short (`A#widget`), as `<file>#<anchor>`. */
export const refs = (list: string): string[] => list.split(" ").filter(Boolean).map((ref) => FILES[ref[0]!]! + ref.slice(1));
