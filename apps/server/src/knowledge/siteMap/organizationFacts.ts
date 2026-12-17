/**
 * The organisation's own facts (name, address, offices with their opening hours, contacts) as a setting that becomes a
 * document. Every public body's site shows them in its footer, which the page reader drops, so «what is the town hall's
 * number?» found nothing. Saved, they are one document in a source of their own («organisation's facts»), added to every
 * assistant when that source is made: answers find them as any page, also in quotes-only mode, and cite them.
 */
import { KnowledgeSourceInput, type OrganizationFacts, type OrganizationFactsView, type Role } from "@m-ai-a/protocol";
import type { Sql } from "../../db/pool.js";
import { deleteSource, getSource, listAssistants, updateAssistant } from "../../db/store.js";
import { notFound, refuseOlderRevision } from "../../lib/errors.js";
import { upsertDocument, type IngestDeps } from "../ingest.js";
import { createSourceChecked } from "../sources.js";
import { GENERATED_PREFIX } from "./listDocument.js";
import { organizationFacts, saveOrganizationFacts } from "./store.js";

/** The external id of the facts' document. */
export const FACTS_EXTERNAL_ID = `${GENERATED_PREFIX}organization`;

/**
 * The document's words, by language (English for the others): labels that carry the words people ask with («number»,
 * «where», «opening hours»), so that a question finds the line it needs.
 */
interface FactWords {
  source: string;
  description: string;
  title: (name: string) => string;
  name: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  offices: string;
  officeAddress: string;
  hours: string;
  page: string;
  notes: string;
}

const WORDS: Record<string, FactWords> = {
  en: {
    source: "Organisation details",
    description: "The organisation's name, address, offices with their opening hours, and contacts, as entered in the console.",
    title: (n) => `${n}: address, offices, opening hours and contacts`,
    name: "Organisation",
    address: "Address (where it is)",
    phone: "Telephone number",
    email: "E-mail",
    website: "Website",
    offices: "Offices and opening hours",
    officeAddress: "Address",
    hours: "Opening hours",
    page: "Page",
    notes: "Notes",
  },
  it: {
    source: "Dati dell'ente",
    description: "Nome, indirizzo, uffici con i loro orari di apertura e contatti dell'ente, come inseriti nella console.",
    title: (n) => `${n}: indirizzo, uffici, orari e contatti`,
    name: "Ente",
    address: "Indirizzo della sede (dove si trova)",
    phone: "Numero di telefono",
    email: "E-mail",
    website: "Sito web",
    offices: "Uffici e orari di apertura al pubblico",
    officeAddress: "Indirizzo",
    hours: "Orari di apertura",
    page: "Pagina",
    notes: "Note",
  },
  de: {
    source: "Angaben zur Organisation",
    description: "Name, Anschrift, Ämter mit ihren Öffnungszeiten und Kontakte der Organisation, wie in der Konsole eingegeben.",
    title: (n) => `${n}: Anschrift, Ämter, Öffnungszeiten und Kontakte`,
    name: "Organisation",
    address: "Anschrift (wo sie sich befindet)",
    phone: "Telefonnummer",
    email: "E-Mail",
    website: "Website",
    offices: "Ämter und Öffnungszeiten",
    officeAddress: "Anschrift",
    hours: "Öffnungszeiten",
    page: "Seite",
    notes: "Hinweise",
  },
  fr: {
    source: "Informations sur l'organisation",
    description: "Nom, adresse, services avec leurs horaires d'ouverture et contacts de l'organisation, tels que saisis dans la console.",
    title: (n) => `${n} : adresse, services, horaires et contacts`,
    name: "Organisation",
    address: "Adresse (où elle se trouve)",
    phone: "Numéro de téléphone",
    email: "E-mail",
    website: "Site web",
    offices: "Services et horaires d'ouverture",
    officeAddress: "Adresse",
    hours: "Horaires d'ouverture",
    page: "Page",
    notes: "Remarques",
  },
  es: {
    source: "Datos de la organización",
    description: "Nombre, dirección, oficinas con su horario de atención y contactos de la organización, tal como se introdujeron en la consola.",
    title: (n) => `${n}: dirección, oficinas, horarios y contactos`,
    name: "Organización",
    address: "Dirección (dónde se encuentra)",
    phone: "Número de teléfono",
    email: "Correo electrónico",
    website: "Sitio web",
    offices: "Oficinas y horario de atención",
    officeAddress: "Dirección",
    hours: "Horario de atención",
    page: "Página",
    notes: "Notas",
  },
  sl: {
    source: "Podatki o organizaciji",
    description: "Ime, naslov, uradi z uradnimi urami in kontakti organizacije, kot so vneseni v konzoli.",
    title: (n) => `${n}: naslov, uradi, uradne ure in kontakti`,
    name: "Organizacija",
    address: "Naslov (kje se nahaja)",
    phone: "Telefonska številka",
    email: "E-pošta",
    website: "Spletna stran",
    offices: "Uradi in uradne ure",
    officeAddress: "Naslov",
    hours: "Uradne ure",
    page: "Stran",
    notes: "Opombe",
  },
};

export const factWords = (language: string): FactWords => WORDS[language] ?? WORDS.en!;

/** One line «**Label:** value», or none without a value; the value on one line. */
const fact = (label: string, value: string | null | undefined): string[] => (value?.trim() ? [`**${label}:** ${value.replace(/\s*\n\s*/g, "; ").trim()}`] : []);

/** The facts as one document: a title, the organisation's own lines, then one section per office. Pure. */
export function factsDocument(f: OrganizationFacts): { title: string; content: string } {
  const w = factWords(f.language);
  const title = w.title(f.name);
  const lines = [
    `# ${title}`,
    "",
    ...fact(w.name, f.name),
    ...fact(w.address, f.address),
    ...fact(w.phone, f.phone),
    ...fact(w.email, f.email),
    ...fact(w.website, f.website),
    ...f.contacts.flatMap((c) => fact(c.label, c.value)),
  ];
  if (f.offices.length) {
    lines.push("", `## ${w.offices}`);
    for (const o of f.offices) {
      lines.push(
        "",
        `### ${o.name}`,
        "",
        ...fact(w.officeAddress, o.address),
        ...fact(w.hours, o.hours),
        ...fact(w.phone, o.phone),
        ...fact(w.email, o.email),
        ...fact(w.page, o.url),
        ...fact(w.notes, o.notes),
      );
    }
  }
  // Two spaces end a line in Markdown: each fact stays on its own line where it is shown.
  return { title, content: lines.map((l) => (l.startsWith("**") ? `${l}  ` : l)).join("\n").trimEnd() };
}

export interface FactsWriter {
  tenantId: string;
  role: Role;
  secretsKey: Buffer;
  /** Who saves, for the assistants' version history. */
  by: string | null;
}

/** The view of the facts as stored: the source of their document and the assistants that search it. */
export async function factsView(sql: Sql, tenantId: string): Promise<OrganizationFactsView> {
  const stored = await organizationFacts(sql, tenantId);
  if (!stored) throw notFound("tenant");
  const source = stored.sourceId ? await getSource(sql, tenantId, stored.sourceId) : null;
  const assistantIds = source ? (await listAssistants(sql, tenantId)).filter((a) => a.source_ids.includes(source.id)).map((a) => a.id) : [];
  return { facts: stored.facts, sourceId: source?.id ?? null, assistantIds, revision: stored.revision };
}

/**
 * Saves the facts (null removes them with their source and its document), one save at a time per organisation. A
 * revision sent that is not the stored one is refused (409 `changed`). The first save, and any after the source was
 * deleted, makes the source and adds it to every assistant (a new version of each); the document is written after.
 */
export async function saveFacts(deps: IngestDeps, w: FactsWriter, facts: OrganizationFacts | null, revision: number | undefined): Promise<OrganizationFactsView> {
  const sql = deps.sql;
  const sourceId = await sql.begin(async (tx) => {
    const stored = await organizationFacts(tx, w.tenantId, true);
    if (!stored) throw notFound("tenant");
    refuseOlderRevision("organization's facts", revision, stored.revision);
    const current = stored.sourceId ? await getSource(tx, w.tenantId, stored.sourceId) : null;
    if (!facts) {
      if (current) await deleteSource(tx, w.tenantId, current.id, w.by);
      await saveOrganizationFacts(tx, w.tenantId, { facts: null, sourceId: null, revision: stored.revision + 1 });
      return null;
    }
    let source = current?.type === "manual" ? current : null;
    if (!source) {
      const words = factWords(facts.language);
      source = await createSourceChecked(tx, w, KnowledgeSourceInput.parse({ name: words.source, type: "manual", description: words.description }));
      const note = `Added the organisation's facts ("${words.source}")`;
      for (const a of (await listAssistants(tx, w.tenantId)).sort((x, y) => (x.id < y.id ? -1 : 1))) {
        if (!a.source_ids.includes(source.id)) await updateAssistant(tx, w.tenantId, a.id, { sourceIds: [...a.source_ids, source.id] }, { by: w.by, note });
      }
    }
    await saveOrganizationFacts(tx, w.tenantId, { facts, sourceId: source.id, revision: stored.revision + 1 });
    return source.id;
  });
  if (sourceId) {
    const source = await getSource(sql, w.tenantId, sourceId);
    if (source) {
      const doc = factsDocument(facts!);
      // No address of its own: the website's home page is a document of another source, and a page is found by its address.
      await upsertDocument(deps, source, { externalId: FACTS_EXTERNAL_ID, title: doc.title, url: null, content: doc.content });
    }
  }
  return factsView(sql, w.tenantId);
}
