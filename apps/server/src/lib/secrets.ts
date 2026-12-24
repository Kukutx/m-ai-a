/**
 * Hides key-like strings in text that came from another server (error bodies, messages), before it
 * is logged: such bodies may echo the request's credentials.
 */

const HIDDEN = "[hidden]";

const RULES: [RegExp, string][] = [
  // Authorization headers and similar: "Bearer abc", "Basic abc".
  [/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${HIDDEN}`],
  // A JSON Web Token on its own, without a name before it: three base64url parts, the first a JSON header ("eyJ").
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, HIDDEN],
  // Header or field names followed by a value: x-api-key: abc, "api_key": "abc", password=abc.
  [/\b((?:x-)?api[_-]?key|access[_-]?token|refresh[_-]?token|token|client[_-]?secret|secret|password|authorization)("?\s*[:=]\s*"?)[^\s"',&}]{4,}/gi, `$1$2${HIDDEN}`],
  // Keys in addresses: ?key=abc, &token=abc, &sig=abc.
  [/([?&](?:key|token|sig|signature|code)=)[^&\s"'#]+/gi, `$1${HIDDEN}`],
  // AWS Bedrock API keys: long-term ABSK..., short-term bedrock-api-key-... (base64).
  [/\b(?:ABSK[A-Za-z0-9+/]{20,}={0,2}|bedrock-api-key-[A-Za-z0-9+/_%-]{20,}={0,2})/g, HIDDEN],
  // Well-known key shapes: sk-..., sk-ant-..., AIza..., ya29. (Google access tokens), ghp_..., xox?-..., AKIA..., ga_admin_..., ga_mcp_... (the API keys of this product; one with two other letters before, as they were before 1.0.45, by its whole length)
  [/\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{30,}|ya29\.[A-Za-z0-9._-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|ga_(?:admin|mcp)_[A-Za-z0-9_-]{8,}|[a-z]{2}_(?:admin|mcp)_[A-Za-z0-9_-]{43,})/g, HIDDEN],
];

export function maskSecrets(text: string): string {
  let out = text;
  for (const [re, to] of RULES) out = out.replace(re, to);
  return out;
}
