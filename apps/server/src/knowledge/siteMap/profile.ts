/**
 * The sections a site of a public body usually has, as data: the words its links use and the addresses it usually
 * keeps them at. Reading a site (readSite.ts) looks for them in its menu, footer and sitemap, and asks for their usual
 * addresses when none names them. Nothing here is tied to one site: these are the words and addresses of the national
 * templates and of the common content systems, in Italian and English. A sector pack may bring its own profile.
 */
import type { SiteSectionKind } from "@m-ai-a/protocol";

export interface SectionKindRule {
  kind: SiteSectionKind;
  /** Link texts that name it, compared without accents, case or extra spaces. */
  labels: RegExp[];
  /** Its usual addresses, most usual first (paths without a final slash). */
  paths: string[];
  /** Proposed ticked as a source of its own when the whole-site source does not read it. */
  ticked: boolean;
  /** Proposed with a generated list of its pages (a question may ask for all of them). */
  listDocument: boolean;
}

export interface SiteProfile {
  kinds: SectionKindRule[];
}

/**
 * Public bodies (municipalities first). The transparency section holds legally binding records in great numbers, where
 * a wrong or outdated answer costs most: it is proposed, never ticked (a person decides).
 */
export const PUBLIC_BODY_PROFILE: SiteProfile = {
  kinds: [
    {
      kind: "services",
      labels: [/^servizi$/, /^servizi (al cittadino|ai cittadini|online|on line|comunali)$/, /^(i nostri |our )?services$/, /^online services$/],
      paths: ["/servizi", "/services"],
      ticked: true,
      listDocument: true,
    },
    {
      kind: "offices",
      labels: [/^uffici$/, /^(gli )?uffici comunali$/, /^unita organizzative$/, /^aree e uffici$/, /^offices$/],
      paths: ["/amministrazione/uffici", "/uffici", "/amministrazione/unita-organizzative", "/unita-organizzative", "/offices"],
      ticked: true,
      listDocument: true,
    },
    {
      kind: "news",
      labels: [/^novita$/, /^notizie$/, /^news$/, /^ultime notizie$/, /^comunicati( stampa)?$/, /^avvisi$/, /^latest news$/],
      paths: ["/novita", "/notizie", "/news", "/comunicati"],
      ticked: true,
      listDocument: false,
    },
    {
      kind: "transparency",
      labels: [/^amministrazione trasparente$/, /^trasparenza$/, /^transparency$/],
      paths: ["/amministrazione-trasparente", "/trasparenza"],
      ticked: false,
      listDocument: false,
    },
  ],
};
