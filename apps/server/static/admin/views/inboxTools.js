// ------------------------------------------------------------------ inbox: the row of tools under the reply box
/**
 * «Send» ends the row at any width and with any tools: when the row is full, first the shortcut beside it goes, then the
 * tools' words from the last tool on (its icon stays, the name in the tip and for screen readers), so the first ones read
 * the same with a tool more after them; last a sentence that tells the person who writes something (`ib-sentence`). One
 * measure for the whole row, taken before it is painted, again when its width, its words or the text's size change;
 * inbox.css hides what `data-gone` and `data-bare` name.
 */
export function keepSendInRow(row) {
  const hint = row.querySelector(".ib-hint");
  const fit = () => {
    const tools = [...row.querySelectorAll(".ib-tool")];
    // How many tools keep their words: all of them, one less, … none.
    const words = [...tools.map((_, i) => tools.length - i), 0];
    const steps = [...(hint?.classList.contains("ib-sentence") ? words : [tools.length]).map((n) => ["", n]), ...words.map((n) => ["hint", n])];
    for (const [gone, n] of steps) {
      row.dataset.gone = gone;
      tools.forEach((tool, i) => tool.toggleAttribute("data-bare", i >= n));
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
