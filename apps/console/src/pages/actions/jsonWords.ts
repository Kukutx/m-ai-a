/** A JSON field that cannot be sent, in words, with the field named as the form shows it. */
import type { I18n } from "@m-ai-a/ui/i18n";

export function jsonProblem(t: I18n["t"], label: string, why: "json" | "object" | "texts"): string {
  switch (why) {
    case "json":
      return t("{0}: not valid JSON. Check the quotes, the commas and the brackets.", label);
    case "object":
      return t("{0}: write a JSON object, between { and }.", label);
    case "texts":
      return t("{0}: each value must be a text in quotes.", label);
  }
}
