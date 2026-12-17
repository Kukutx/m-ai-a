import { createHash } from "node:crypto";

/**
 * An anonymous visitor's subject: a one-way tag of the id their browser keeps (`anonymousId`), never that id. The id is
 * what lets a browser read its conversations again; the subject is what the server stores and what exports, webhooks,
 * actions and the console show, so none of those can be turned back into the id. One tenant's tag says nothing about
 * another's. Migration 080 wrote the subjects stored before 1.0.55 (`anon:<id>`) in this form: keep the two in step.
 */
export function anonymousSubject(tenantId: string, anonymousId: string): string {
  return `anon:${createHash("sha256").update(`m-ai-a anonymous subject:${tenantId}:${anonymousId}`).digest("hex").slice(0, 32)}`;
}

/** The form of anonymousSubject; anything else after `anon:` is an id as subjects held it before 1.0.55. */
const TAGGED = /^anon:[0-9a-f]{32}$/;

/**
 * The subject a session token stands for. Anonymous tokens signed before 1.0.55 carry `anon:<id>`: they stand for the
 * tag of that id until they expire (SESSION_TTL_SECONDS after the upgrade, 12 hours by default), so a tab left open
 * across the upgrade keeps its conversation. Remove in 1.0.56.
 */
export function currentSubject(tenantId: string, kind: string, subjectId: string): string {
  return kind === "anonymous" && subjectId.startsWith("anon:") && !TAGGED.test(subjectId) ? anonymousSubject(tenantId, subjectId.slice(5)) : subjectId;
}
