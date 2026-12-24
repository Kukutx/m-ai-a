/**
 * A reply the visitor has not seen yet, the chat closed or the tab in the background (1.0.55): the tab's title says so,
 * «(1) Nuova risposta · <the page's title>», until the visitor looks at the chat. A page that sets its own title
 * meanwhile keeps it.
 */
export class TitleNote {
  private n = 0;
  /** The page's own title, and the one written here. */
  private base = "";
  private ours = "";

  constructor(private readonly text: () => string) {}

  /** One more reply not seen. */
  add() {
    // The page changed its title meanwhile (a single-page site): that one is the page's now.
    if (!this.n || document.title !== this.ours) this.base = document.title;
    this.n++;
    this.ours = `(${this.n}) ${this.text()}${this.base ? ` · ${this.base}` : ""}`;
    document.title = this.ours;
  }

  /** Seen: the page's title again, unless the page set another meanwhile. */
  clear() {
    if (!this.n) return;
    this.n = 0;
    if (document.title === this.ours) document.title = this.base;
    this.ours = "";
  }
}
