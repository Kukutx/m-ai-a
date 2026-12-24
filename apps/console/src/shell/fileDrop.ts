/**
 * Files dropped or pasted beside the button that chooses them (the classic console's lib/fileDrop.js): while the window
 * that takes them is open a file dropped anywhere, or pasted, is chosen (useFileDrop); elsewhere a dropped file does
 * nothing (keepPage): the browser would open it in place of the page. Everything can be done with the button too.
 */
import * as React from "react";

const hasFiles = (e: DragEvent): e is DragEvent & { dataTransfer: DataTransfer } => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

/** Whether a file's name ends as one of `accept` (".pdf,.docx"): what the button's own window lets choose. */
function accepted(name: string, accept: string): boolean {
  const end = /\.[^.]+$/.exec(name.toLowerCase())?.[0];
  return !!end && accept.split(",").includes(end);
}

/**
 * `more` added to the files `chosen` before. One with the name of an earlier one takes its place, as it would in the
 * source; one of a kind the button does not offer is not taken (`refused`: their names).
 */
export function joinFiles(chosen: readonly File[], more: readonly File[], accept: string): { files: File[]; refused: string[] } {
  const files = new Map(chosen.map((f) => [f.name, f]));
  const refused: string[] = [];
  for (const f of more) {
    if (accepted(f.name, accept)) files.set(f.name, f);
    else refused.push(f.name);
  }
  return { files: [...files.values()], refused };
}

/** What was dropped or pasted: its files, and whether a folder was among them (a browser gives it as a file of its name). */
export interface Dropped {
  files: File[];
  folder: boolean;
}
function contents(data: DataTransfer): Dropped {
  const entries = [...data.items].filter((i) => i.kind === "file").map((i) => i.webkitGetAsEntry?.() ?? null);
  const files = [...data.files];
  // The two lists go together, one entry a file.
  const folder = (_: File, i: number) => entries.length === files.length && entries[i]?.isDirectory === true;
  return { files: files.filter((f, i) => !folder(f, i)), folder: files.some(folder) };
}

/** A file dropped where the page takes none is not opened by the browser. A file field takes its own. */
export function keepPage(): void {
  const guard = (e: DragEvent) => {
    if (e.defaultPrevented || !hasFiles(e) || (e.target instanceof Element && e.target.closest('input[type="file"]:enabled'))) return;
    e.preventDefault();
    // The pointer does not promise a copy.
    e.dataTransfer.dropEffect = "none";
  };
  // On the window: after whoever takes files on the page.
  window.addEventListener("dragover", guard);
  window.addEventListener("drop", guard);
}

/** While `open`, `take` gets every file dropped or pasted; whether files are over the page now. */
export function useFileDrop(open: boolean, take: (dropped: Dropped) => void): boolean {
  const [over, setOver] = React.useState(false);
  const latest = React.useRef(take);
  React.useEffect(() => {
    latest.current = take;
  });
  React.useEffect(() => {
    if (!open) return;
    const dragover = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setOver(true);
    };
    // Out of the browser's window: nothing is entered.
    const dragleave = (e: DragEvent) => {
      if (!e.relatedTarget) setOver(false);
    };
    const drop = (e: DragEvent) => {
      setOver(false);
      if (!hasFiles(e)) return;
      e.preventDefault();
      latest.current(contents(e.dataTransfer));
    };
    const paste = (e: ClipboardEvent) => {
      if (!e.clipboardData?.files.length) return;
      e.preventDefault();
      latest.current(contents(e.clipboardData));
    };
    document.addEventListener("dragover", dragover);
    document.addEventListener("dragleave", dragleave);
    document.addEventListener("drop", drop);
    document.addEventListener("paste", paste);
    return () => {
      setOver(false);
      document.removeEventListener("dragover", dragover);
      document.removeEventListener("dragleave", dragleave);
      document.removeEventListener("drop", drop);
      document.removeEventListener("paste", paste);
    };
  }, [open]);
  return over;
}
