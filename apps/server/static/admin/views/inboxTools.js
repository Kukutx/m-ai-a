// ------------------------------------------------------------------ inbox: the row of tools under the reply box
/**
 * «Send» ends the row at any width and with any tools: when the row is full, first the shortcut beside it goes, then the
 * tools' words (their icons stay, the name in the tip and for screen readers), last a sentence that tells the person who
 * writes something (`ib-sentence`). One measure for the whole row, taken before it is painted, again when its width, its
 * words or the text's size change; inbox.css hides what `data-gone` names.
 */
export function keepSendInRow(row) {
  const hint = row.querySelector(".ib-hint");
  const fit = () => {
    const steps = hint?.classList.contains("ib-sentence") ? ["", "words", "words hint"] : ["", "hint", "hint words"];
    for (const gone of steps) {
      row.dataset.gone = gone;
      if (row.scrollWidth <= row.clientWidth) return;
    }
  };
  // Its last button too, which grows with the text's size where the row's width does not.
  const sizes = new ResizeObserver(fit);
  for (const el of [row, row.lastElementChild]) sizes.observe(el);
  new MutationObserver(fit).observe(row, { subtree: true, childList: true, characterData: true, attributeFilter: ["class"] });
  void document.fonts?.ready.then(fit);
  return row;
}
