/**
 * Inputs whose outputs must stay byte for byte as in 1.0.46 while nothing new is set (1.0.47): public configs of
 * widgets and assistants, and prompts. The outputs of 1.0.46 (2f171a1) are in p047-1.0.46.json, written from these
 * inputs on that code; its system prompts were written again with the sentence 1.0.47 adds to the citation rule
 * (cited sources are shown under the answer), the one change made on purpose.
 */
import { DEFAULT_ACCENT_COLOR } from "@m-ai-a/protocol";
import { LANGUAGE_FILES } from "../../src/i18n/languages/index.js";
import type { SourcePassage } from "../../src/models/types.js";
import type { buildSystemPrompt, buildUserTurn } from "../../src/runs/prompt.js";

/** The quotes-only notice as worded before 1.0.54 (made plainer then), in the languages of the configs pinned before it. */
const NOTICE_BEFORE = {
  it: "L'assistente risponde con i passaggi delle fonti, senza scrivere un riassunto.",
  en: "The assistant answers with passages from its sources, without writing a summary.",
} as const;

/** A public config as text with the quotes-only notice worded as before 1.0.54, a change made on purpose since. */
export const withNoticeBefore = (text: string): string =>
  Object.entries(NOTICE_BEFORE).reduce((s, [l, old]) => s.replaceAll(JSON.stringify(LANGUAGE_FILES[l as keyof typeof NOTICE_BEFORE].messages.quotesModeNotice).slice(1, -1), old), text);

/** A public config as text with the colour a widget got before 1.0.56 when none was chosen, a change made on purpose since. */
export const withAccentBefore = (text: string): string => text.replace(`"accentColor":"${DEFAULT_ACCENT_COLOR}"`, '"accentColor":"#2563eb"');

/** A public config as text without where a new widget shows the AI notice (not at all since 1.0.56), a change made on purpose since. */
export const withPlaceBefore = (text: string): string => text.replace(',"aiNotice":"off"', "");

/** An assistant and a widget, as created through the admin API. */
export const PUBLIC_CASES: Record<string, { assistant: Record<string, unknown>; widget: Record<string, unknown> }> = {
  defaults: { assistant: { name: "A" }, widget: {} },
  handoff: {
    assistant: {
      name: "B",
      handoff: { enabled: true, message: "We will reply soon.", url: "https://www.example.org/contact", label: null },
      style: { tone: "formal", length: "short", timeZone: "Europe/Rome", quotesMinRelevance: 0.2 },
    },
    widget: { defaultLocale: "it", texts: { en: { subtitle: "Help" } } },
  },
  versions: { assistant: { name: "C", mainLanguage: "it", texts: { en: { greeting: "Hello", suggestions: ["Opening hours?"] } } }, widget: { defaultLocale: "en" } },
};

type SystemInput = Parameters<typeof buildSystemPrompt>[0];
type UserInput = Parameters<typeof buildUserTurn>[0];

/** Named prompt inputs over tone, length, tools, masking, memory, playbooks and grounding, and user turns. `style` parses a style. */
export function* promptCases(style: (v: object) => SystemInput["style"]): Generator<[string, { system?: SystemInput; user?: UserInput }]> {
  const base = { assistantName: "Front desk", instructions: "Help residents of Example with municipal services." };
  yield ["system no-style", { system: { ...base, groundedOnly: true } }];
  const tools = { none: undefined, search: { search: true, handoff: false, actions: false }, all: { search: true, handoff: true, actions: true } };
  for (const tone of ["neutral", "friendly", "formal"])
    for (const length of ["short", "medium", "detailed"])
      for (const [t, toolSet] of Object.entries(tools))
        for (const masked of [false, true])
          for (const memory of [false, true])
            for (const playbooks of [undefined, [{ name: "returns", description: "How to handle a return" }]])
              for (const groundedOnly of [true, false])
                yield [
                  `system ${tone} ${length} ${t} masked=${masked} memory=${memory} playbooks=${!!playbooks} grounded=${groundedOnly}`,
                  { system: { ...base, groundedOnly, style: style({ tone, length }), tools: toolSet, masked, memory, playbooks } },
                ];
  const passage: SourcePassage = { index: 1, documentId: "doc_1", title: "Waste tax", url: "https://www.example.org/tari", heading: "Payment", content: "Pay by 31 March.", published: "2026-01-10" };
  const now = { date: new Date("2026-12-11T10:00:00Z"), timeZone: "Europe/Rome" };
  for (const answerIn of [undefined, "German"])
    for (const sources of [[], [passage]])
      for (const clock of [undefined, now])
        for (const memoryFacts of [undefined, ["Prefers e-mail"]])
          yield [
            `user answerIn=${answerIn} sources=${sources.length} now=${!!clock} memory=${!!memoryFacts}`,
            { user: { question: "Come pago la TARI?" as never, sources, now: clock, answerIn, memory: memoryFacts as never } },
          ];
}
