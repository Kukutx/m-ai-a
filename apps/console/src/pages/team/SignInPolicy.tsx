/**
 * The organization's sign-in rules (second factor for everyone, session limits, presets): the Team page keeps its
 * place after single sign-on and passwords. The sign-in policy line (P5, feat/criteri-accesso) owns this file and
 * fills it; until then it shows nothing.
 */
import type { Me } from "@m-ai-a/protocol";

export function SignInPolicyCard(_: { me: Pick<Me, "role"> }) {
  return null;
}
