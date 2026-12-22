// Bundles the classic console for production: `dist/admin/` gets one stylesheet, one script and the translations, named
// by their content, and the page that loads them, with its small classic scripts (theme.js) written in it. The page and
// the script name each file with the hash of its whole content (integrity), so a browser takes one cut on its way for
// one that did not come, and the console asks for it again; not every browser notices the cut by itself. In the sources
// the console stays plain ES modules with no build step (static/admin/), which is what development loads; served that
// way, a first visit asks for about 80 files, and a server or a shared host that takes few requests at once refuses some
// of them (HTTP 503 or 508).
// What the page loads is read from static/admin/index.html, so a stylesheet or a script added there is in the bundle.
//   node scripts/bundleConsole.mjs [folder] [console's sources]     default: dist/admin, static/admin
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { build, transform } from "esbuild";

const SOURCE = join(dirname(fileURLToPath(import.meta.url)), "..", "static", "admin");
/** Files the page names that the server takes from the tokens package (app.ts: /admin/fonts/*, /admin/frame.css). */
const FROM_TOKENS = { "fonts/fonts.css": "@m-ai-a/tokens/fonts.css", "frame.css": "@m-ai-a/tokens/frame.css" };
const STYLESHEET = /<link rel="stylesheet" href="\.\/([\w./-]+)">\n?/g;
const SCRIPT = /<script src="\.\/([\w./-]+)"><\/script>/g;
const MODULE = /<script type="module" src="\.\/([\w./-]+)"><\/script>/g;
// The browsers of the console: the sources run unbundled in them, so nothing is rewritten for older ones.
const common = { minify: true, legalComments: "none", target: "esnext", charset: "utf8" };

export async function bundleConsole(out, source = SOURCE) {
  const sourceOf = (rel) => (FROM_TOKENS[rel] ? fileURLToPath(import.meta.resolve(FROM_TOKENS[rel])) : join(source, rel));
  const small = async (code) => (await transform(code, common)).code.trim();
  // The page without the scripts written in it, and those, made small.
  const parts = (await readFile(sourceOf("index.html"), "utf8")).split("<script>");
  const inline = [""];
  for (let i = 1; i < parts.length; i++) {
    const end = parts[i].indexOf("</script>");
    inline[i] = await small(parts[i].slice(0, end));
    parts[i] = parts[i].slice(end);
  }
  const html = parts.join("<script>");
  const styles = [...html.matchAll(STYLESHEET)].map((m) => m[1]);
  const scripts = [...html.matchAll(SCRIPT)].map((m) => m[1]);
  const modules = [...html.matchAll(MODULE)].map((m) => m[1]);
  // A tag written another way would stay in the page and point at a file the bundle leaves out.
  const tags = (html.match(/\brel=["']?stylesheet|<script/g) ?? []).length - (parts.length - 1);
  if (!styles.length || modules.length !== 1 || tags !== styles.length + scripts.length + 1)
    throw new Error(`static/admin/index.html has ${tags} tags of stylesheets and scripts, of which ${styles.length} + ${scripts.length} + ${modules.length} are understood; see scripts/bundleConsole.mjs`);

  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  /** Writes a file under a name made from its content, with its compressed forms beside it: its name and its integrity. */
  const write = async (name, ext, code) => {
    const file = `${name}.${createHash("sha256").update(code).digest("hex").slice(0, 10)}.${ext}`;
    const params = { [constants.BROTLI_PARAM_SIZE_HINT]: code.length, [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT };
    await writeFile(join(out, file), code);
    await writeFile(join(out, `${file}.br`), brotliCompressSync(code, { params }));
    await writeFile(join(out, `${file}.gz`), gzipSync(code, { level: 9 }));
    return [file, `sha384-${createHash("sha384").update(code).digest("base64")}`];
  };

  const css = await build({
    ...common,
    bundle: true,
    write: false,
    stdin: { contents: styles.map((rel) => `@import ${JSON.stringify(sourceOf(rel).replaceAll("\\", "/"))};`).join("\n"), resolveDir: source, loader: "css" },
    // The fonts stay where the server has them: a browser downloads one only when the theme's stack uses it.
    plugins: [{ name: "fonts", setup: (b) => b.onResolve({ filter: /\.woff2$/ }, ({ path }) => ({ path: `./fonts/${path.replace(/^\.\//, "")}`, external: true })) }],
  });
  // The translations, whose names and integrity the script holds (lib/i18n.js).
  const catalogs = {};
  for (const file of (await readdir(join(source, "i18n"))).filter((f) => f.endsWith(".json"))) {
    const lang = file.slice(0, -".json".length);
    catalogs[lang] = await write(lang, "json", Buffer.from(JSON.stringify(JSON.parse(await readFile(join(source, "i18n", file), "utf8")))));
  }
  const js = await build({
    ...common,
    bundle: true,
    write: false,
    format: "esm",
    entryPoints: [sourceOf(modules[0])],
    external: ["/widget/*", "/admin/*"],
    define: { "import.meta.catalogs": JSON.stringify(catalogs) },
  });
  const [cssFile, cssHash] = await write("console", "css", Buffer.from(css.outputFiles[0].contents));
  const [jsFile, jsHash] = await write("console", "js", Buffer.from(js.outputFiles[0].contents));
  // The classic scripts run before the first paint: in the page they need no request a busy server could refuse.
  const plain = {};
  for (const rel of scripts) plain[rel] = await small(await readFile(sourceOf(rel), "utf8"));

  let first = true;
  const page = parts
    .map((part, i) => inline[i] + part)
    .join("<script>")
    .replace(STYLESHEET, () => (first ? ((first = false), `<link rel="stylesheet" href="./${cssFile}" integrity="${cssHash}">\n`) : ""))
    .replace(SCRIPT, (_, rel) => `<script>${plain[rel]}</script>`)
    .replace(MODULE, `<script type="module" src="./${jsFile}" integrity="${jsHash}"></script>`);
  await writeFile(join(out, "index.html"), page);
  return { styles, css: cssFile, js: jsFile, bytes: { css: css.outputFiles[0].contents.length, js: js.outputFiles[0].contents.length } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const done = await bundleConsole(resolve(process.argv[2] ?? "dist/admin"), process.argv[3] && resolve(process.argv[3]));
  console.log(`console: ${done.js} ${done.bytes.js} B, ${done.css} ${done.bytes.css} B (${done.styles.length} stylesheets)`);
}
