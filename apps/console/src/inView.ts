/**
 * For the `ref` of what appears in answer to a press, such as why a save was refused: brought into view as it comes. In
 * a window taller than the screen (a phone, large text) it lies past the pinned footer, and the press seems to do
 * nothing. The window's own scroll padding keeps it clear of its header and footer.
 */
export const intoView = (el: HTMLElement | null): void => el?.scrollIntoView?.({ block: "nearest" });
