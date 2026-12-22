/**
 * Languages written right to left: the panel mirrors for them, and so does a card in one of them in another panel. Its
 * own module, imported only by the chat's files: the loader stays as small as it is.
 */
export const RTL = new Set(["ar", "he", "fa", "ur", "yi", "ps", "ckb", "dv", "sd", "ug"]);
