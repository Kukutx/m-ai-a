// What a field's label says besides the field's name. A field that may be left empty says so in its label, «(optional)»
// in the console's languages (docs/console-form-pattern.md rule 5); an error message names the field without it.
// No imports: the browser tests read the same pattern (e2e/form-audit.js).

/** «(optional)» at the end of a label, as each language writes it: (optional), (facoltativo/a/i/e), （可选）. */
export const OPTIONAL_MARK = /\s*[(（](?:optional|facoltativ[oaie]|可选)[)）]/i;

/** A label without its «(optional)»: the field's name, as an error message or a data-label gives it. */
export const bareLabel = (text) => String(text).replace(OPTIONAL_MARK, "").trim();
