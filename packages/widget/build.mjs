// Builds dist/loader.js (tiny, embed this) and dist/assistant.<hash>.js (lazy-loaded UI).
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { TARGETS, newerApis, shippedProblems, shippedScripts, unsupportedApis } from "./compat.mjs";

const pkg = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8"));

// CSS in /* css */ template literals ships without comments and line breaks (the source keeps them).
// A break is dropped next to { } ; , where CSS never needs it, else it becomes a space.
const compactCss = (css) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .replace(/\s*\n\s*/g, (m, i, s) => (/[{};,]/.test(s[i - 1] ?? "") || /[{}]/.test(s[i + m.length] ?? "") ? "" : " "))
    .trim();
const css = {
  name: "compact-css",
  setup(b) {
    b.onLoad({ filter: /[\\/]src[\\/].*\.ts$/ }, async ({ path }) => {
      const src = await readFile(path, "utf8");
      if (!src.includes("/* css */ `")) return undefined;
      // Plain ${name} values are kept as they are; templates with other ${} or escapes are left whole.
      return { contents: src.replace(/\/\* css \*\/ `((?:[^`$\\]|\$\{\w+\})*)`/g, (_, t) => "`" + compactCss(t) + "`"), loader: "ts" };
    });
  },
};
const common = { bundle: true, minify: true, format: "iife", target: TARGETS, legalComments: "none", write: false, plugins: [css] };

await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });

// Larger text and answers read aloud (access.ts, 1.0.55): fetched by the chat UI only for the widgets that offer them.
const accessChunk = await build({ ...common, entryPoints: ["src/access.ts"] });
const accessCode = accessChunk.outputFiles[0].contents;
const accessFile = `access.${createHash("sha256").update(accessCode).digest("hex").slice(0, 10)}.js`;
await writeFile(`dist/${accessFile}`, accessCode);

// The chat UI and the loader keep `?.` as written. For chrome90 esbuild rewrites every `a?.b` as `a == null ? void 0 : a.b`
// (10 KB in the chat UI, 126 B gzip in the loader, paid on every page view), only because V8 8.0-9.0 (Chrome 80-90)
// mishandle spread arguments in a call inside an optional chain, `a?.(...b)` or `a?.b(...c)` (crbug.com/v8/11558; Babel's
// bugfix-v8-spread-parameters-in-optional-chaining rewrites just those). Neither has such a call: a check below, on the
// files as shipped, keeps it so. Every other `?.` and `??` runs natively in all the targets.
const chains = { "optional-chain": true };

const app = await build({ ...common, entryPoints: ["src/app.ts"], supported: chains, define: { __VERSION__: JSON.stringify(pkg.version), __ACCESS_FILE__: JSON.stringify(accessFile) } });
const appCode = app.outputFiles[0].contents;
const hash = createHash("sha256").update(appCode).digest("hex").slice(0, 10);
const appFile = `assistant.${hash}.js`;
await writeFile(`dist/${appFile}`, appCode);
await writeFile("dist/assistant.js", appCode);

// The button styles and moving hints of 1.0.47 (launcher-look.ts): fetched by the loader only for the widgets that use
// them, so the default button's weight does not grow.
const lookChunk = await build({ ...common, entryPoints: ["src/launcher-look.ts"] });
const lookCode = lookChunk.outputFiles[0].contents;
const lookFile = `launcher.${createHash("sha256").update(lookCode).digest("hex").slice(0, 10)}.js`;
await writeFile(`dist/${lookFile}`, lookCode);

const loader = await build({
  ...common,
  entryPoints: ["src/loader.ts"],
  supported: chains,
  define: { __VERSION__: JSON.stringify(pkg.version), __APP_FILE__: JSON.stringify(appFile), __LOOK_FILE__: JSON.stringify(lookFile) },
});
await writeFile("dist/loader.js", loader.outputFiles[0].contents);

// The Markdown renderer as a module, so the admin console shows answers the way the widget does.
const markdown = await build({ ...common, format: "esm", entryPoints: ["src/markdown.ts"] });
await writeFile("dist/markdown.js", markdown.outputFiles[0].contents);
// The built-in icons and the text colour on the accent, so the console's preview draws the button as the widget does.
const look = await build({ ...common, format: "esm", entryPoints: ["src/shared.ts"] });
await writeFile("dist/look.js", look.outputFiles[0].contents);
await writeFile("dist/manifest.json", JSON.stringify({ version: pkg.version, loader: "loader.js", app: appFile, launcher: lookFile, access: accessFile }, null, 2));

// The interface texts of each language but English (which the chat UI holds): dist/i18n/<code>.json, fetched only for
// the language in use (src/i18n/load.ts). UTF-8 JSON: fetch reads it as UTF-8 whatever the charset, so letters stay unescaped.
const i18n = await build({ ...common, format: "esm", entryPoints: ["src/i18n/index.ts"] });
const { STRINGS, ADDRESS_FORMS, textsIn } = await import(`data:text/javascript;base64,${Buffer.from(i18n.outputFiles[0].contents).toString("base64")}`);
await mkdir("dist/i18n", { recursive: true });
const langFiles = Object.entries(STRINGS)
  .filter(([code]) => code !== "en")
  .map(([code, t]) => [`i18n/${code}.json`, Buffer.from(JSON.stringify(t))]);
// The same in each form of address (1.0.47), for an assistant set to one: <code>.formal.json and <code>.informal.json, the
// language's texts in that form where index.ts VARIANTS has them, else its usual texts (so no form is ever a 404).
const formFiles = Object.keys(STRINGS)
  .filter((code) => code !== "en")
  .flatMap((code) => ADDRESS_FORMS.map((form) => [`i18n/${code}.${form}.json`, Buffer.from(JSON.stringify(textsIn(code, form)))]));
for (const [name, body] of [...langFiles, ...formFiles]) await writeFile(`dist/${name}`, body);
// One language in the chat UI: the texts of every language in it mean that index.ts was imported there.
if (app.outputFiles[0].text.match(/\bcloseChat:/g)?.length !== 1) {
  console.error("widget: the chat UI holds the texts of more than one language (import i18n/en.ts, not i18n/index.ts)");
  process.exit(1);
}
// What only the open chat needs stays in the chat UI: the button's close cross (shared.ts CLOSE_ICON, by its value), the
// open panel's stacking (theme.ts resolveTheme) and its print rule (styles.ts).
const { CLOSE_ICON } = await import(`data:text/javascript;base64,${Buffer.from(look.outputFiles[0].contents).toString("base64")}`);
for (const [what, text] of [["the close cross (CLOSE_ICON)", CLOSE_ICON], ["the open panel's stacking (--ga-z-index-open)", "--ga-z-index-open"], ["the panel's rules (.ga-panel)", ".ga-panel"]]) {
  if (!text || loader.outputFiles[0].text.includes(text)) {
    console.error(`widget: loader.js holds ${what}, which only the open chat needs: keep it in the chat UI`);
    process.exit(1);
  }
}
// What only the reading aids need stays in their own file (access.ts), checked by their class names on both files.
for (const text of ["ga-text-group", "ga-speak", "voiceschanged"]) {
  if (!accessChunk.outputFiles[0].text.includes(text) || app.outputFiles[0].text.includes(text) || loader.outputFiles[0].text.includes(text)) {
    console.error(`widget: the chat UI or the loader holds the reading aids' "${text}", or ${accessFile} lacks it: keep them in access.ts`);
    process.exit(1);
  }
}
// What only the button styles and moving hints of 1.0.47 need stays in their own file (launcher-look.ts), checked by
// their class names on both files, so a renamed class cannot pass unseen.
for (const text of ["ga-l-capsule", "ga-line", "ga-lines"]) {
  if (!lookChunk.outputFiles[0].text.includes(text) || loader.outputFiles[0].text.includes(text)) {
    console.error(`widget: loader.js holds the button styles' "${text}", or ${lookFile} lacks it: keep them in launcher-look.ts`);
    process.exit(1);
  }
}
// No call with spread arguments inside an optional chain in the chat UI and the loader as shipped (Chrome 80-90, see `chains`).
// ESLint's parser finds them; it is tried on such calls first, so a check that finds nothing cannot pass unseen.
const { Linter } = await import("eslint");
const spreadInChain = (code) =>
  new Linter().verify(code, [
    {
      languageOptions: { ecmaVersion: "latest", sourceType: "script" },
      rules: { "no-restricted-syntax": ["error", { selector: "ChainExpression CallExpression > SpreadElement", message: "spread argument in an optional chain" }] },
    },
  ]);
const spreadFound = [app, loader].flatMap((b) => spreadInChain(b.outputFiles[0].text));
if (spreadInChain("a?.(...b); c?.d(...e); f?.g.h(...i); j?.k(l)?.m(...n); o(...p); q?.(r);").length !== 4 || spreadFound.length) {
  console.error(`widget: the chat UI or loader.js has a call with spread arguments inside an optional chain, or the check failed: ${spreadFound.map((m) => `${m.line}:${m.column} ${m.message}`).join("; ") || "the check found none in its sample"}`);
  process.exit(1);
}

// Type declarations for sites written in TypeScript: served as /widget/m-ai-a.d.ts.
// Built from the public types in shared.ts so they cannot drift from the code.
const shared = await readFile(new URL("./src/shared.ts", import.meta.url), "utf8");
// \r?\n: a Windows checkout has CRLF line endings, and a "}\r" line would never end the type below.
const sharedLines = shared.split(/\r?\n/);
const pick = (name) => {
  const at = sharedLines.findIndex((l) => new RegExp(`^export (interface|type) ${name}\\b`).test(l));
  if (at < 0) throw new Error(`build: type ${name} not found in shared.ts`);
  let from = at;
  while (from > 0 && /^\s*(\/\*\*|\*)/.test(sharedLines[from - 1])) from--; // its doc comment
  let to = at;
  if (sharedLines[at].startsWith("export interface")) while (sharedLines[to] !== "}") to++;
  else while (!sharedLines[to].trimEnd().endsWith(";")) to++;
  return sharedLines.slice(from, to + 1).join("\n").replace(/^export /m, "");
};
const PUBLIC = ["PageContextInput", "UserTokenProvider", "EventName", "ToolRegistration", "Listener", "SearchResult", "MAiAApi"];
await writeFile(
  "dist/m-ai-a.d.ts",
  `// m-ai-a widget ${pkg.version}: types of window.MAiA and window.MAiAConfig.
// Add this file to your project (or reference it) to type the global API.
export {};
declare global {
${PUBLIC.map(pick).join("\n").replace(/^(?=.)/gm, "  ")}
  /** Options for loading the widget without data-* attributes (set before loader.js runs). */
  interface MAiAConfig {
    widgetId: string;
    apiBase?: string;
    locale?: string;
    position?: "bottom-right" | "bottom-left";
    /** "#rrggbb", or "auto" to use the host page brand colour (--ga-brand, --bs-primary, .btn-primary, meta theme-color). */
    accentColor?: string;
    /** Element read for the host brand colour, "tag.class.class" (default ".btn.btn-primary"; "" = none). */
    accentProbe?: string;
    mode?: "light" | "dark" | "auto";
    /** Design preset: "default", "institutional", "minimal", "rounded" or "mascot" (docs/theming.md). */
    preset?: "default" | "institutional" | "minimal" | "rounded" | "mascot";
    icon?: "chat" | "help" | "support" | "sparkle";
    iconUrl?: string;
    launcherLabel?: string;
    teaser?: string;
    teaserDelay?: number;
    launcher?: boolean;
    open?: boolean;
    pageContext?: boolean;
    /** false leaves the answer text out of the "message" event. */
    messageContent?: boolean;
    /** Stacking order of the button (0 to 2147483647); default: the widget setting, then the preset. */
    zIndex?: number;
    /** Stacking order of the open panel (0 to 2147483647); default: the widget setting, then above accessibility and cookie widgets. */
    zIndexOpen?: number;
    /** Distance in px (0 to 400) of the button and panel from the side and the bottom of the window. */
    offsetX?: number;
    offsetY?: number;
    /** Floating button shape; default: the widget setting, then the preset (round). */
    launcherShape?: "circle" | "square";
    /** "session" keeps the conversation only until the tab is closed (shared computers); default: the widget setting. */
    storage?: "local" | "session";
    /** Nonce for the widget's <style> elements on pages whose CSP needs one (default: the loader script's nonce). */
    nonce?: string;
    target?: string;
    /** Your own wording for any of the widget's texts, by key (e.g. for a language it does not ship). */
    strings?: Record<string, string>;
  }
  type EmbedAssistantApi = MAiAApi; // the old name, an alias until 1.0.48
  type EmbedAssistantConfig = MAiAConfig; // the old name, an alias until 1.0.48
  interface Window {
    MAiA?: MAiAApi;
    MAiAConfig?: MAiAConfig;
    EmbedAssistant?: MAiAApi; // the old name, an alias until 1.0.48
    EmbedAssistantConfig?: MAiAConfig; // the old name, an alias until 1.0.48
  }
}
`,
);

// ASCII only: a CDN may serve the chunks without a charset on a page in another encoding (write \u escapes in regexes).
for (const [name, code] of shippedScripts("dist")) {
  const at = code.search(/[\u0080-￿]/);
  if (at >= 0) {
    console.error(`widget: ${name} has a non-ASCII character at ${at}: ${JSON.stringify(code.slice(at - 30, at + 10))}`);
    process.exit(1);
  }
}

// Nothing newer than the supported browsers (compat.mjs), in our code or a dependency's: it would throw there. The
// check is tried on samples first, so a check that finds nothing cannot pass unseen: one of each kind it finds, none
// in a string, a field of ours or a use checked for first, and syntax newer than ES2020. Every script of dist/ is read,
// whatever wrote it.
const sampled = newerApis(
  'a.at(-1); const { hasOwn: h } = Object; const c = structuredClone; /a/v; "b.at(-1)"; f.at + 1; /(?i:a)/; ' +
    'globalThis.AbortSignal.timeout(1); new TextDecoderStream(); typeof structuredClone == "function" && structuredClone(c);',
).map((f) => f.key);
if (sampled.sort().join() !== "AbortSignal.timeout,TextDecoderStream,at,hasOwn,regex,structuredClone,v" || newerApis("o.k ??= 1").length !== 1) {
  console.error("widget: the check for newer built-ins (compat.mjs) does not find them in its samples");
  process.exit(1);
}
// And eslint-plugin-compat on the same browsers (compat.mjs's unsupportedApis), also tried on samples first.
if (unsupportedApis("new TextDecoderStream(); new BroadcastChannel('a'); navigator.locks.request('a', f);", []).length !== 3) {
  console.error("widget: eslint-plugin-compat (compat.mjs) does not find the Web APIs of its samples");
  process.exit(1);
}
const problems = shippedProblems("dist");
if (problems.length) {
  for (const p of problems) console.error(`widget: ${p}`);
  process.exit(1);
}

const kb = (b) => `${(b.length / 1024).toFixed(1)} KB`;
console.log(`widget ${pkg.version}: loader.js ${kb(loader.outputFiles[0].contents)}, ${appFile} ${kb(appCode)}, ${lookFile} ${kb(lookCode)}, ${accessFile} ${kb(accessCode)}, ${langFiles.map(([n, b]) => `${n} ${kb(b)}`).join(", ")}, ${formFiles.length} files in a form of address`);

// Size budget: catches a runtime import that drags a library (e.g. zod from the protocol package) into the bundle.
// The loader runs on every page view, so it also has a gzip budget (what visitors actually download).
// 18 KB raw / 7.5 KB gzip (was 14 / 6, measured 17.2 / 7.2 in 1.0.41): the launcher styles are design tokens with
// fallbacks and the loader resolves the theme before the chat UI exists (preset, host brand colour with one probe,
// contrast fix, stacking, offsets, focus halo). The rest is hardening for hostile pages: constructed stylesheets
// (no inline <style>, so a strict CSP works), DOM-clobbering checks, the command queue, launcher texts in 8 languages.
// 18.3 / 7.6 KB in 1.0.42 (measured 18,714 / 7,708 B): one language order shared with the chat UI, the warning for a second
// tag, and starting the chat UI on the next page while a request for a person is open (its unread badge). The system
// font stack (one constant for every preset) is paid for by shipping the launcher CSS compact as well.
// 18.5 / 7.7 KB (2026-12-03, 1.0.43; measured 18,851 / 7,790 B with zlib, 137 / 22 B more): the open panel's own stacking
// level (data-z-index-open, saved setting, preset, default), resolved with the button's. The loader's copy of the panel
// z-index rule is gone: styles.ts sets it.
// App 189.2 KB (was 164; measured 159.9 before and 189.1 after the 1.0.42 fixes): lazy-loaded on hover or open. The 1.0.42
// fixes add following an answer again after a reload, the queue for a question asked meanwhile, upload reasons, the
// unread badge, handoff notices kept across reloads, the fixed AI tag, and 17 texts in 8 languages (non-ASCII is written
// as \u escapes, so Chinese and Japanese texts take 6 bytes a character). Shipping the CSS compact (compactCss) saves 2.1 KB; three texts no code used were removed.
// The last 0.2 KB: page tools taken over by another page once the one that asked is gone (Web Locks), refused users
// kept apart, and the short wait for identify() on pages that kept a signed-in user's state.
// 190.2 KB (measured 190.0): shared computers and several tabs. identify() during a session request, one wait shared
// by every caller, nothing kept loaded before the visitor is known, page tools started once across tabs and pages in
// the back/forward cache, and the unread badge after a network error.
// 190.5 KB (measured 195,069 B, 516 B more): one record per run and per page tool call, kept forward only and swept
// after an hour (tabs writing at once undid each other's), the same user identified again keeps the chat, pages in
// the back/forward cache wait for their own tools and stop waiting for a run's lock (a question being sent goes on),
// and a refused lock counts as none (the page that asked runs its tools). The AI tag as plain text, in the line under every
// answer, fits in the same room.
// 191.5 KB (measured 196,027 B, 958 B more): readable links. A bare address shows its host and path, without its
// parameters (also when read aloud), and a link alone in its paragraph shows as a button.
// 192.2 KB (2026-12-03, 1.0.43; measured 196,812 B, 738 B more): a source number never starts a line (the end of the word
// before it, the numbers after it and their punctuation kept together), names cut with "…" shown whole on hover, and the
// AI notice marked with the language of its texts.
// 192.8 KB (2026-12-03, 1.0.43; measured 197,385 B, 573 B more): a person taking over shows at once while the chat is
// open, also without a request (the conversation followed while the visitor looks at it, picked up where it stopped).
// 193.2 KB (2026-12-03, 1.0.43; measured 197,774 B, 389 B more): review fixes. Nothing followed once the widget is
// removed, a conversation whose load failed followed once used, and the word kept with a source number made of letters,
// digits and punctuation only, cut only between characters (never inside an emoji, a flag or a joined letter), with four
// numbers at most together.
// 193.4 KB (2026-12-03, 1.0.43; measured 197,969 B, 195 B more): the open panel's own stacking level, with its token.
// 193.8 KB (2026-12-04, 1.0.43; measured 198,399 B, 430 B more): one link after a closing colon ("Book here: [Book](…) [1]")
// shows as a button too, on a line of its own, with its source numbers beside it; no link inside a list item does.
// 200 KB (2026-12-04, 1.0.43; measured 204,467 B, 6,068 B more): the acknowledgement of the privacy notice before the
// first question, with its texts in the eight languages of the widget (1.75 KB; non-Latin letters as \u escapes).
// 170 KB (2026-12-07, 1.0.43; measured 162,920 B, 41,821 B less than the 204,741 B before), lowered so the saving is
// not used up unseen: the chat UI holds English only; the other seven languages are files of their own
// (dist/i18n/<code>.json, 4.9-6.6 KB, 2.3-2.9 KB gzip), fetched for the language in use. Where the language files are
// written, a check fails the build if the texts of more languages come back into the chat UI.
// Loader 19.0 / 7.9 KB (2026-12-07, 1.0.43; measured 19,342 / 8,045 B, 491 / 255 B more than 18,851 / 7,790): the
// language choice shared with the chat UI (the button's label and teaser follow the visitor's language), the language
// file fetched beside the chat UI so it opens in that language, and a 3-second limit on that fetch.
// Loader 20.0 / 8.3 KB (2026-12-09, 1.0.45; measured 20,198 / 8,468 B, 1,028 / 411 B more than 19,170 / 8,057 after the
// rename): the old names the widget still reads until 1.0.48 (scripts/rename/INVENTORY.md, aliases 1 to 6). Lower it
// again when they go.
// Loader, same budgets (2026-12-09, 1.0.45; measured 19,351 / 8,256 B, 872 / 229 B less than 20,223 / 8,485 with the pause): room
// for the next widget changes. 95 B gzip: what only the open chat needs left for the chat UI (the button's close cross, the
// panel's stacking and print rule); the rest runs before the first open. 126 B: `?.` kept as written (the loader's build).
// The loader names the chat UI's file by its content hash: those 10 hex characters cost 4-8 B of gzip depending on which
// they are (3,000 random hashes), so a change to the chat UI alone moved the loader's measure. It is measured with a fixed
// name plus the most the hash costs, or as it is when that is more: what visitors download, never under-counted.
// 182 KB (2026-12-11, 1.0.47; measured 186,022 / 57,235 B gzip, 11,972 / 3,377 B more than 174,050 / 53,858): asking
// before a request for a person (the card with Yes and No, from the person button, a typed request and the assistant's
// offer), the wait with the minutes waited and its cancel button, the end at the server's limit followed in every tab,
// and the office's contacts after it.
// 183 KB (2026-12-11, 1.0.47; measured 186,496 / 57,469 B gzip at the raise, 474 / 234 B more than 182 KB's measure):
// the handoff card's answers kept as a line after a reload, waits and offers on the server's clock (its Date header and
// its times), the focus kept in the chat when a card goes, contacts that break only between their parts, the wait's
// second line; less the line after two minutes' wait.
// Loader, same budgets (2026-12-12, 1.0.47; measured 19,754 / 8,436 B, 221 / 101 B more than 19,533 / 8,335): the hook
// that fetches the button styles and moving hints when the server marks the config (`launcherLook`), for 3 s at most,
// the name of that file (a second hash, counted as above), and no hint while paused or opened at load. Their code is
// that file (launcher.<hash>.js, 14,340 / 5,938 B), with its own budget: 15 KB (was 14 KB for 12,710 B before the
// review's fixes). Only widgets that use the styles fetch it, so it costs a default widget nothing.
// 185 KB (2026-12-14, 1.0.49; measured 189,007 / 58,205 B gzip, 1,636 / 487 B more than 187,371 / 57,718): the theme's
// pictures, the header's own image, the one beside the assistant's answers and the one above the greeting.
// 187 KB (2026-12-14, 1.0.49; measured 191,408 / 58,998 B gzip, 4,037 B more than 187,371): keeping a conversation on
// this device from the menu (the item and its line, the notice, the kept record with its days, a reopened tab's History).
// 189 KB (2026-12-14, 1.0.49; measured 193,064 / 59,470 B gzip): both of the above together.
// 2026-12-14, 1.0.49: app 184 KB (measured 187,945 / 57,862 B gzip) for the welcome screen kept after a declined
// handoff and the focus kept in the chat when a suggested question goes; that file 19 KB (measured 18,563 / 6,921 B
// gzip) for the label's close button remembered per tab, the moving image once per tab, the always or on-hover label,
// the hint above or beside the button with its own close, and the ring drawn around transparent pictures.
// 190 KB (2026-12-14, 1.0.49; measured 193,632 / 59,612 B gzip): all of the above together; that file 18,656 / 6,940 B.
// 191 KB (2026-12-14, 1.0.49; measured 194,778 / 59,918 B gzip, 1,146 B more): SVG pictures drawn in the site's colour.
// 185 KB (2026-12-14, 1.0.49; measured 189,251 / 58,252 B gzip, 1,880 / 534 B more than 187,371 / 57,718, which left
// 21 B under 183 KB): operator hours. Whether someone from the team answers now, on the start screen and as a dot on the
// person button; a request not passed on outside hours shown with the office's contacts and no wait; a wait outside
// hours that says when the team is back; the settings read again once the opening or closing time has passed. The
// loader is unchanged (19,754 B).
// 190 KB (2026-12-14, 1.0.49; measured 193,682 / 59,340 B gzip, 4,431 / 1,326 B more than 189,251 / 58,014): the
// leave-a-contact form (its fields, checks, privacy line, English texts and styles), off unless the widget turns it on.
// 197 KB (2026-12-14, 1.0.49; measured 201,081 / 61,819 B gzip): all of the above together, with operator hours and the
// leave-a-contact form. The chat UI is still loaded only on hover or open; the loader every page loads is unchanged.
// 2026-12-14, 1.0.49: loader 21 / 8.7 KB (measured 20,785 B / 8,820 B gzip with the hash, about 1,000 / 400 B more than
// 19,760 B before) and app 198 KB (measured 202,262 / 62,065 B gzip with the welcome picture fix, about 1,200 B more than without): the font
// settings. The button and the hint use the saved font and text size before the chat is loaded, so the loader reads the
// page's font and the visitor's browser text size itself; every text size of the chat takes the scale.
// App 199 KB (2026-12-14, 1.0.49; measured 202,876 / 62,483 B gzip, 614 B more): pictures in the site's colour read
// only from the assistant's host or the page's own site, follow a new accent, and a refused one is not asked again.
// App 200 KB (2026-12-14, 1.0.49; measured 203,847 / 62,653 B gzip): the leave-a-contact form's review fixes (the privacy
// acknowledgement, a person who joined meanwhile).
// 1.0.50: five more languages (Slovenian, Romanian, Albanian, Arabic, Ukrainian) with the right-to-left panel, and the
// privacy acknowledgement's version per language. Measured loader 21,199 / 8,989 B gzip (8,995 with the hash; the button
// texts of each language are in it), app 204,918 / 63,248 B, that file 19,737 / 7,290 B: loader gzip 8.9 KB, app 201 KB,
// that file 19.5 KB.
// That file 21 KB (2026-12-15, 1.0.50; measured 21,449 / 7,712 B gzip, rounded up to the next 256 B): #153's button
// texts and hint descriptions in five more languages, with #157's one pill for the button text and the hint, the accent
// line clear of the text, and a press on the text that always opens the chat.
// That file 21.25 KB (2026-12-15, 1.0.50; measured 21,548 B, rounded up to the next 256 B): #163's destroy() that also
// removes the file's own key listener, with #157's pill.
// App 212 KB (2026-12-15, 1.0.50; measured 217,078 / 66,606 B gzip, rounded up to the next 256 B; 12,011 / 3,308 B more
// than without them, 205,067 / 63,298 with #157): dictation until the visitor stops it, files uploaded when picked, the
// picture viewer, files to a person. Each stays off unless the widget turns it on; the loader is unchanged.
// App 212.5 KB (2026-12-15, 1.0.50; measured 217,422 B, rounded up to the next 256 B): the files and dictation above with
// #163's destroy() that also removes the chat's own listeners.
// App 210 KB (2026-12-15, 1.0.50; measured 214,076 / 65,068 B gzip, 10,229 B more than 203,847): a calm chat. The line under
// messages on hover or tap, one source marker per paragraph, quick replies, an empty chat that starts as a conversation
// (or the start screen as before), asking before showing a conversation the visitor closed (not while another tab shows
// it), deleting it from the menu.
// App 211 KB (2026-12-15, 1.0.50; measured 215,230 B with main's five more languages and the calm chat together).
// App 222.5 KB (2026-12-15, 1.0.50; measured 227,744 / 69,187 B gzip, rounded up to the next 256 B): the calm chat with
// the dictation, files and picture viewer above, together.
// App 222.75 KB (2026-12-15, 1.0.50; measured 227,911 / 69,210 B gzip, rounded up to the next 256 B): the console's
// settings in categories, with the accent for outlines and dots kept at 3:1 on the panel (`uiColor` in theme.ts, 167 B).
// App 223 KB (2026-12-15, 1.0.50; measured 228,212 / 69,296 B gzip, rounded up to the next 256 B): with the above, files
// picked for a person stay in the tray while the question whether to continue shows, until the visitor chooses.
// App 223.75 KB (2026-12-15, 1.0.50; measured 228,982 / 69,513 B gzip, rounded up to the next 256 B): with the above, the
// question shown whenever the chat opens while it waits (also after a Continue that failed), a retry there that starts no
// conversation, and Send, a pasted or a dropped file there that ask to choose first (one more text in each language).
// App 224.75 KB (2026-12-15, 1.0.50; measured 229,928 / 69,743 B gzip, rounded up to the next 256 B): with the above, the
// draft of the conversation held behind the question kept out of sight until Continue brings it back, and Send waiting
// while Continue loads.
// App 225.5 KB (2026-12-15, 1.0.50; measured 230,672 / 69,892 B gzip, rounded up to the next 256 B): with the above, the
// interaction review's fixes (44 px dictation buttons and retry on phones, quick-reply hover only with a hovering pointer,
// "Upload failed." beside the retry in each language), the message box, the tray and who answers out of sight while
// an open decides whether to ask first, and the institutional preset's section titles in the primary colour.
// That file 27.5 KB (2026-12-16, 1.0.52; measured 27,605 / 9,852 B with zlib, 6,042 / 2,024 B more than 21,563 / 7,828):
// the hint as one sequence of lines (hint-sequence.ts, its timers frozen while the tab is hidden, also from the start),
// shown on hover and focus too, once through under a resting pointer, coming and going with a motion of its own, one
// line fading out before the next fades in, its width easing between them, closed under the pointer and kept closed
// there until the pointer leaves, a question asked only once read and aimed at, the × kept on touch screens with a
// finger-sized target. Only the widgets with the 1.0.47 button settings fetch it; the loader is unchanged.
// App 226.5 KB (2026-12-17, 1.0.54; measured 231,790 / 70,381 B gzip, 1,204 / 253 B more than 230,586 / 70,128, rounded
// up to the next 256 B): the start screen's picture beside the greeting, one start at a time under the question whether
// to continue, list rows of one height, a thinner scrollbar, a new conversation at each open with the way back to the
// last one, never while a person handles it or while another tab shows it.
// App 229.75 KB (2026-12-17, 1.0.54; measured 235,243 / 70,687 B gzip, 3,453 / 306 B more than 231,790 / 70,381, rounded
// up to the next 256 B): the new look (bubbles, pills, the header's round picture, the start's fade, the pill field), the
// AI notice on one line after the first answer and none while a person answers, the button to the newest content.
// App 230.25 KB (2026-12-17, 1.0.54; measured 235,392 / 70,748 B gzip with #221's 56 B, 4,806 / 1,074 B more than 1.0.53's 230,586 / 69,674,
// with under 1 KB over it): the redesign's visible changes after review, the AI notice in full on two lines, the name in the
// header on two lines at most with room for one, the cancel button under the waiting text, notices
// closer together and an answer's actions in view before one, Bootstrap Italia's blue for `institutional` without a site colour.
// App 231 KB (2026-12-17, 1.0.54; measured 236,146 / 70,947 B gzip, 5,560 / 1,273 B more than 1.0.53's 230,586 / 69,674,
// with under 1 KB over it): with the above, the offer of a person kept in view with its answers while it grows (a
// ResizeObserver on the messages), the placeholder for a person without a name, :has() only under @supports.
// App 235 KB (2026-12-17, 1.0.55; measured 240,108 / 71,882 B gzip, 3,817 / 697 B more than 231 KB's 236,291 / 71,185):
// the institutional preset's own look (styles/institutional.ts), its rules under the preset's attribute.
// App 237 KB (2026-12-21, 1.0.55; measured 242,251 / 72,405 B gzip, 2,143 / 523 B more than 235 KB's 240,108 / 71,882):
// the question at the first close whether to keep the conversation on this device (features.keepAsk), its English texts.
// App 238 KB (2026-12-21, 1.0.55; measured 243,014 / 72,606 B gzip, 763 / 201 B more than 237 KB's 242,251 / 72,405):
// that question's review fixes (focus, storage full, paused, inline) and the way back to the previous conversation kept
// for the tab.
// App 240 KB (2026-12-21, 1.0.55; measured 245,165 / 73,298 B gzip, 2,151 / 692 B more than 238 KB's 243,014 / 72,606):
// each kept conversation kept on its own (a new anonymous id per conversation, the server's count before keeping), the
// card's own-device line, the box emptied with Delete conversation.
// App 280 KB (2026-12-21): 1.0.55 working value while the night lines land; measured release 244,261 B; the final value is
// set at the cut.
// App 290 KB (2026-12-22, 1.0.55; measured 287,316 B with release 37d1a6b3 and #280, 596 B over 280 KB; loader 21,376 B and
// 9,091 B gzip, 22 B of gzip left): still the working value, with room for the lines behind it. The growth is features, no
// library: #265 about 9.6 KB, #280 about 7 KB, #293 and #296 about 17 KB. The final value is set at the cut from the
// measured bundle.
// App 303 KB (2026-12-22, 1.0.56; measured 309,933 B, 861 B more than release e917bc44's 309,072): a request that finds its
// group by itself: the server's card for the person button, the card with every group in its place, the button that changes
// the group while the request waits.
// App 304 KB (2026-12-22, 1.0.56; a few bytes over 303 KB): on a phone, after sending, one ring around the box and none on
// the send button the page moved the focus to.
// App 307 KB (2026-12-23, 1.0.58; measured 313,968 B, 3,349 B more than release 1.0.57's 310,619): an end for every request
// that gets no answer (client.ts, bounded), Stop at once whatever is on its way, a question asked again by its key.
// App 308 KB (2026-12-23, 1.0.58; measured 314,533 B, 565 B more): words that come back join what the visitor typed since,
// in the order they were sent, with the caret and the files kept.
// App 309 KB (2026-12-23, 1.0.58; measured 315,463 B): the words that come back, a silent connection, the contact form kept and
// the double tap together 71 B over 308 KB.
// App 318 KB (2026-12-23, 1.0.58; measured 325,446 B, was 315,463). 4,848 B: the second request beside the first, answers
// that come late, a stop that finds its question again, messages to a person told apart. 5,135 B: reading in the chat:
// earlier messages on scrolling up, new ones counted instead of moving the reader, what another tab added, CSS zoom.
// App 309 KB (2026-12-24, 1.0.59; measured 315,838 B, was 325,626 before), lowered so the saving is not used up unseen: `?.`
// kept as written, as in the loader (see `chains`), 10,178 B less. 390 B more: a proxy's 404 told from the API's own, what
// another tab asked before a person wrote, a text with many masked addresses compared at once.
// App 310 KB (2026-12-24, 1.0.59; measured 316,441 B): a conversation opened while a new one is being made keeps its place and id.
// App 313 KB (2026-12-24, 1.0.59; measured 320,141 B, was 316,561). 3,580 B: an answer being written or stopped without its
// Markdown signs (begun in markdown.ts), an answered offer and its notice in one frame, the header one height with the whole
// name of who answers.
// App 314 KB (2026-12-24, 1.0.59; measured 321,104 B): in an answer being written the stars of a note ("22 €*") told from an
// italic's, one sign inside the other, a table right under a line of text.
// Loader gzip 9 KB (2026-12-24, 1.0.59; measured 9,170 B with the hash, 58 B more): the settings asked again when the
// server did not answer (a restart), so the button comes by itself.
// App 315 KB (2026-12-24, 1.0.59; measured 322,537 B): while a person answers the header's title is them, and their
// joining, the close and the next message each change in one step.
// App 316 KB (2026-12-24, 1.0.59; measured 322,602 B): a person's stream that is cut as soon as it opens is opened again after
// 2.5 seconds, not ten times a second.
// App 317 KB (2026-12-24, 1.0.59; measured 324,001 B, 712 B more): the list of conversations brings the older ones, a page
// at a time.
const BUDGET = { loader: 21 * 1024, loaderGzip: 9 * 1024, app: 317 * 1024, look: 27.5 * 1024 };
const HASH_GZIP = 8;
const loaderGzip = Math.max(
  gzipSync(loader.outputFiles[0].contents).length,
  gzipSync(loader.outputFiles[0].text.replace(appFile, appFile.replace(/[0-9a-f]{10}/, "0".repeat(10))).replace(lookFile, lookFile.replace(/[0-9a-f]{10}/, "1".repeat(10)))).length + 2 * HASH_GZIP,
);
console.log(`widget ${pkg.version}: loader.js gzip ${loaderGzip} B with the hash at most (budget ${Math.floor(BUDGET.loaderGzip)} B)`);
if (loader.outputFiles[0].contents.length > BUDGET.loader || loaderGzip > BUDGET.loaderGzip || appCode.length > BUDGET.app || lookCode.length > BUDGET.look) {
  const limit = (n) => `${(n / 1024).toFixed(1)} KB`;
  console.error(
    `widget bundle over budget (loader ${kb(loader.outputFiles[0].contents)} / ${limit(BUDGET.loader)}, gzip ${(loaderGzip / 1024).toFixed(1)} KB / ${limit(BUDGET.loaderGzip)}, app ${kb(appCode)} / ${limit(BUDGET.app)}, ${lookFile} ${kb(lookCode)} / ${limit(BUDGET.look)})`,
  );
  process.exit(1);
}
