/**
 * Files dropped or pasted, beside the button that chooses them (Knowledge → Upload files). While its window is open a file
 * dropped anywhere, or pasted, is chosen; elsewhere in the console a dropped file does nothing (keepPage): the browser would
 * open it in place of the page. The button works as before, and everything can be done without dragging (WCAG 2.5.7).
 */
import { tx } from "./i18n.js";
import { announce, fmtBytes, h, icon } from "./ui.js";

const hasFiles = (e) => !!e.dataTransfer?.types && [...e.dataTransfer.types].includes("Files");

/** Whether a file's name ends as one of `accept` (".pdf,.docx"): what the button's own window lets choose. */
export function accepted(name, accept) {
  const end = /\.[^.]+$/.exec(String(name).toLowerCase())?.[0];
  return !!end && accept.split(",").some((x) => x.trim().toLowerCase() === end);
}

/**
 * `more` added to the files `chosen` before. One with the name of an earlier one takes its place, as it would in the
 * source; one of a kind the button does not offer is not taken (`refused`: their names).
 */
export function joinFiles(chosen, more, accept) {
  const files = new Map([...chosen].map((f) => [f.name, f]));
  const refused = [];
  for (const f of more) {
    if (accepted(f.name, accept)) files.set(f.name, f);
    else refused.push(f.name);
  }
  return { files: [...files.values()], refused };
}

/** The first names of a list, and that there are more. */
const names = (list) => list.slice(0, 3).join(", ") + (list.length > 3 ? ", …" : "");

/** What was dropped or pasted: its files, and whether a folder was among them (a browser gives it as a file of its name). */
function contents(data) {
  const entries = [...(data.items ?? [])].filter((i) => i.kind === "file").map((i) => i.webkitGetAsEntry?.() ?? null);
  const files = [...data.files];
  // The two lists go together, one entry a file.
  const folder = (_, i) => entries.length === files.length && entries[i]?.isDirectory === true;
  return { files: files.filter((f, i) => !folder(f, i)), folder: files.some(folder) };
}

/** A file dropped where the page takes none is not opened by the browser. A file field takes its own. */
export function keepPage() {
  const guard = (e) => {
    if (e.defaultPrevented || !hasFiles(e) || e.target?.closest?.('input[type="file"]:not([disabled])')) return;
    e.preventDefault();
    // The pointer does not promise a copy.
    e.dataTransfer.dropEffect = "none";
  };
  // On the window: after whoever takes files on the page.
  window.addEventListener("dragover", guard);
  window.addEventListener("drop", guard);
}

/**
 * Drop and paste for a file field that takes several: the field keeps the files, so what checks and sends them does not
 * change, and hears `change` as after its button. `el`: the line that says it and the files chosen, each with its
 * «Remove». `within(dlg, open)`: from now until `dlg` closes, while `open()`. `sent()`: they went; the next ones are a new choice.
 */
export function fileDrop(input) {
  let gone = false;
  const list = h("ul", { class: "file-list", "aria-label": tx("Files chosen"), hidden: true });
  const said = h("p", { class: "small bad", hidden: true });
  const el = h("div", { class: "file-drop" }, h("p", { class: "hint", text: tx("You can also drag the files here, or paste them.") }), said, list);

  const choose = (files) => {
    const data = new DataTransfer();
    for (const f of files) data.items.add(f);
    input.files = data.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const draw = () => {
    const files = gone ? [] : [...input.files];
    list.hidden = !files.length;
    list.replaceChildren(
      ...files.map((f, i) =>
        h(
          "li",
          {},
          h("span", { class: "file-name", dir: "auto", text: f.name }),
          h("span", { class: "muted small", text: fmtBytes(f.size) }),
          h(
            "button",
            {
              class: "btn icon-btn ghost",
              type: "button",
              "aria-label": tx("Remove {0}", f.name),
              title: tx("Remove"),
              onclick: () => {
                choose(files.filter((x) => x !== f));
                // The next file's, or the last one's; with none left, the field.
                (list.querySelectorAll("button")[Math.min(i, files.length - 2)] ?? input).focus();
              },
            },
            icon("close"),
          ),
        ),
      ),
    );
  };
  const say = (text) => {
    said.textContent = text;
    said.hidden = !text;
  };
  input.addEventListener("change", () => {
    gone = false;
    say("");
    draw();
  });

  const take = (data) => {
    const { files, folder } = contents(data);
    const now = joinFiles(gone ? [] : input.files, files, input.accept);
    const taken = now.refused.length < files.length;
    if (taken) choose(now.files);
    const why = [
      now.refused.length ? tx("Kind of file not accepted: {0}", names(now.refused)) : null,
      folder ? tx("A folder cannot be added: open it and drag its files.") : null,
    ].filter(Boolean);
    say(why.join(" "));
    announce([taken ? tx("Files chosen: {0}", now.files.length) : null, ...why].filter(Boolean).join(". "));
  };

  return {
    el,
    sent() {
      gone = true;
      say("");
      draw();
    },
    within(dlg, open) {
      dlg.dataset.drop = tx("Drop the files here");
      const mark = (on) => dlg.classList.toggle("drop-on", on);
      const listeners = {
        dragover: (e) => {
          if (!hasFiles(e) || !open()) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          mark(true);
        },
        // Out of the browser's window: nothing is entered.
        dragleave: (e) => e.relatedTarget || mark(false),
        drop: (e) => {
          mark(false);
          if (!hasFiles(e) || !open()) return;
          e.preventDefault();
          take(e.dataTransfer);
        },
        paste: (e) => {
          if (!e.clipboardData?.files.length || !open()) return;
          e.preventDefault();
          take(e.clipboardData);
        },
      };
      for (const [kind, run] of Object.entries(listeners)) document.addEventListener(kind, run);
      dlg.addEventListener("close", () => {
        for (const [kind, run] of Object.entries(listeners)) document.removeEventListener(kind, run);
      });
    },
  };
}
