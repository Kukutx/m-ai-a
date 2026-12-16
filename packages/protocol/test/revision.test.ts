import { describe, expect, it } from "vitest";
import {
  ActionPatch,
  AssistantPatch,
  KnowledgeSourcePatch,
  McpServerPatch,
  PlaybookPatch,
  RestoreVersionInput,
  SavedReplyPatch,
  VerifiedAnswer,
  VerifiedAnswerInput,
  WidgetPatch,
} from "../src/index.js";

describe("revision (1.0.52)", () => {
  const edits = { WidgetPatch, AssistantPatch, KnowledgeSourcePatch, McpServerPatch, ActionPatch, PlaybookPatch, SavedReplyPatch, RestoreVersionInput };

  it("every edit takes it, optional, a whole number from 0", () => {
    for (const [name, schema] of Object.entries(edits)) {
      expect(schema.parse({}), name).not.toHaveProperty("revision");
      expect(schema.parse({ revision: 0 }), name).toMatchObject({ revision: 0 });
      expect(schema.parse({ revision: 2_147_483_647 }), name).toMatchObject({ revision: 2_147_483_647 });
      for (const bad of [-1, 1.5, "3", null, 2_147_483_648]) expect(schema.safeParse({ revision: bad }).success, `${name} ${String(bad)}`).toBe(false);
    }
    expect(VerifiedAnswerInput.parse({ id: "ans_1", question: "Q", answer: "A", revision: 4 }).revision).toBe(4);
  });

  it("reads a resource from an older server, which has none, as 0", () => {
    const answer = { id: "va_1", sourceId: "src_1", question: "Q", answer: "A", documentId: null, updatedBy: null, createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z" };
    expect(VerifiedAnswer.parse(answer).revision).toBe(0);
    expect(VerifiedAnswer.parse({ ...answer, revision: 3 }).revision).toBe(3);
  });
});
