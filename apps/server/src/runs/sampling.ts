/**
 * How an assistant's answers are sampled (1.0.55): its temperature (AnswerStyle.temperature), spread into the model
 * call of an answer (`...samplingOf(a)`). Each provider sends it only where its model accepts it, and a deployment whose
 * answers carry a watermark that needs sampling keeps the model's default (models/).
 */
import { styleOf, type AssistantRow } from "../db/store.js";

export function samplingOf(a: Pick<AssistantRow, "style">): { temperature?: number } {
  const t = styleOf(a).temperature;
  return typeof t === "number" ? { temperature: t } : {};
}
