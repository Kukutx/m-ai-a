// m-ai-a admin console: the shell (menu, header, account menu) and the router.
// Plain ES modules; talks only to /v1/admin/*. Pages live in views/, shared code in lib/. No build step in development:
// the build packs what index.html lists into one script and one stylesheet (scripts/bundleConsole.mjs).
import { allowed, askToSignInAgain, findSession, finishSso, isPerson, loginView, me, newConsoleOffered, openProviderConsole, PROVIDER_CONSOLE, sessionEnded, signedIn, signOut, tryNewConsole } from "./lib/auth.js";
import { cookieSession, saidByServer, useSession } from "./lib/session.js";
import { knownOrganizations, learnOrganizationName, organizationName, setPasswordView, signInTo } from "./lib/signin.js";
import { pageTitle } from "./lib/brand.js";
import { tx } from "./lib/i18n.js";
import { cancelRefresh, registerShell } from "./lib/nav.js";
import { GROUPS, VIEWS } from "./lib/pages.js";
import { mountHelp } from "./lib/help.js";
import { composes } from "./lib/filters.js";
import { keepPage } from "./lib/fileDrop.js";
import { foldRows } from "./lib/foldRows.js";
import { mountMenu, showCurrent } from "./lib/menu.js";
import { mountSide } from "./lib/side.js";
import { KEY, app, brand, drawFrame, errorNotice, errorText, field, focusBack, h, icon, inSavedForm, isFault, keeps, langSelect, markUnsaved, mayLeave, notice, platformRoleName, roleName, serverBusy, signedInHere, skipLink, supportLine, themeSelect } from "./lib/ui.js";
import { mountUpdate, watchVersion } from "./lib/update.js";
import { consoleVersion } from "./lib/version.js";
import { stopWaiting, watchWaiting } from "./lib/waiting.js";
import { answers, resumeAlerts } from "./lib/alerts.js";
import { awayMark } from "./lib/presence.js";
import { startTips } from "./lib/tip.js";
import { leaveToast } from "./lib/saving.js";

// ------------------------------------------------------------------ shell + router
let routeSeq = 0;
let shownView = null;

function groupOf(name) {
  return GROUPS().find(([, ids]) => ids.includes(name))?.[0] ?? null;
}

/**
 * Shows the view named in the URL. The page on screen stays until the new one has its content, so the
 * layout never collapses to an empty page while data loads; a slow new view shows its header and a
 * loading line after a moment. A refresh of the same view replaces it in place, keeping the scroll position.
 */
async function route() {
  cancelRefresh();
  // Signed out (a late refresh, say): the sign-in page stays as it is.
  if (!me) return;
  const seq = ++routeSeq;
  const address = location.hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  // Opened from the phone's Home screen (the manifest's «#/app», http/consoleApp.ts): the requests, for who answers them.
  const asked = address === "app" && answers() ? "inbox" : address || "overview";
  const known = Object.hasOwn(VIEWS, asked) && allowed(VIEWS[asked].perm);
  const name = known ? asked : Object.keys(VIEWS).find((v) => allowed(VIEWS[v].perm));
  const view = VIEWS[name];
  // An address without a page (none, an old one, or one not for this person): it becomes that of the page shown, which the
  // menu marks and the page's own style reads.
  // The first page's own address without its name keeps what follows (the days: #/?days=30).
  if (view && address !== name) history.replaceState(history.state, "", `#/${name}${address ? "" : location.hash.replace(/^#?\/?/, "")}`);
  document.querySelectorAll(".nav [data-view]").forEach((b) => {
    b.setAttribute("aria-current", b.dataset.view === name ? "page" : "false");
  });
  showCurrent();
  const main = document.querySelector("main:not(.login)");
  // Picking a page in the drawer closes it and moves focus to the page that opens.
  closeNav(main);
  if (!main || !view) return;
  pageTitle(view.title);
  const changed = shownView !== name;
  shownView = name;
  const group = groupOf(name);
  const content = h("div", { class: "content" });
  const page = h(
    "section",
    { class: "page pending", "aria-busy": "true", "aria-labelledby": "page-title", "data-route": location.hash || `#/${name}` },
    h("div", { class: "page-head" }, h("div", {}, group ? h("div", { class: "eyebrow", text: group }) : null, h("h1", { id: "page-title", text: view.title }))),
    content,
  );
  main.append(page);
  let shown = false;
  const show = () => {
    if (shown || seq !== routeSeq) return;
    shown = true;
    // The pages before.
    const old = [...main.children].filter((child) => child !== page && child.matches(".page"));
    page.classList.remove("pending");
    // Only from a page of the very same route (the same conversation, say), and after the new page
    // is visible, so it can take the focus.
    const same = old.filter((child) => child.dataset.route === page.dataset.route);
    keepUnsaved(same, page);
    keepDrafts(same, page);
    keepAgain(old, page);
    keepFocus(same, page);
    for (const child of old) child.remove();
    before = null;
    if (changed) window.scrollTo(0, 0);
  };
  const loading = h("div", { class: "loading", role: "status" }, h("span", { class: "spinner" }), tx("Loading…"));
  const slow = changed
    ? setTimeout(() => {
        // Nor under the question about leaving, asked while it was read.
        if (seq !== routeSeq || leaving) return;
        content.before(loading);
        show();
      }, 200)
    : null;
  try {
    await view.render(content);
  } catch (err) {
    if (err.status === 401 && saidByServer(err) && !changed) {
      // The session ended during a refresh: keep the page on screen (and what was typed in it).
      clearTimeout(slow);
      page.remove();
      return;
    }
    if (isFault(err)) console.error(err);
    // A refresh of the same page that fails (a poll, Sync, the server busy for a moment) keeps the page on screen, with
    // what was typed in it, and says at its top that it could not be updated.
    const current = changed ? null : [...main.children].find((child) => child !== page && child.matches(".page:not(.pending)") && child.dataset.route === page.dataset.route);
    if (current) {
      page.remove();
      if (seq !== routeSeq) return;
      current.querySelector("[data-refresh-error]")?.remove();
      const line = notice(tx("This page could not be updated; it still shows what it showed before. {0}", errorText(err)), true);
      line.dataset.refreshError = "";
      current.querySelector(".content")?.prepend(line);
      return;
    }
    // A server still busy after the console asked again by itself: the person asks when they like, as if opening the page.
    const again = () => ((shownView = null), route());
    content.replaceChildren(errorNotice(err), serverBusy(err) ? h("button", { class: "btn", type: "button", text: tx("Try again"), onclick: again }) : "");
  }
  clearTimeout(slow);
  loading.remove();
  page.removeAttribute("aria-busy");
  const finish = async () => {
    // Nor under the characters an input method puts together in a search: drawn now, the page would break them off.
    while (leaving || composes()) await (leaving?.catch(() => {}) ?? new Promise((r) => setTimeout(r, 50)));
    if (seq === routeSeq) show();
    else if (!shown) page.remove();
  };
  // The question about leaving opened while this was read: the page under it stays as it is until the answer. Who asked for
  // this page does not wait for that: it may be a save, and the question waits for the saves.
  if (leaving) return { drawn: finish() };
  await finish();
}

// A refresh of the same page (a poll, a reload after an action) must not drop what someone typed or where they were.
// A control on the new page is the same one when it has the same kind, name and text, in the row of the same name
// (the n-th of its like, when there are several). A toggle names itself with data-focus-key, whatever it says now
// (Enable and Disable of one person). A row is a table's, or a list's item that names itself with data-row (a quick
// reply).
const ROWS = "tr, [data-row]";
const rowName = (x) => {
  const row = x.closest(ROWS);
  return row?.dataset.row ?? row?.cells?.[0]?.textContent ?? "";
};
const identity = (x) =>
  [x.tagName, x.type, x.name, x.getAttribute("aria-label"), x.placeholder, x.dataset.focusKey ?? (x.matches("input, textarea, select") ? "" : x.textContent), rowName(x)].join("\n");
function counterpart(el, old, page) {
  const alike = (root) => [...root.querySelectorAll(el.tagName)].filter((x) => identity(x) === identity(el));
  return alike(page)[alike(old).indexOf(el)];
}
/** Moves the focus to `x`; false when it cannot take it (switched off, hidden, gone). */
const take = (x) => {
  x?.focus({ preventScroll: true });
  return Boolean(x) && document.activeElement === x;
};

// A part of a page that names itself with data-keep (the search glossary of Knowledge) and whose form has unsaved
// changes or is being saved (data-saving) stays as it is: it takes the place of its new copy, with its rows added or
// removed, its focus and its cursor. Checked when the new page is shown, so a redraw that began before the first change
// (a poll, Sync) keeps it too. So does a part that shows a later save (data-revision) than its new copy, read before it.
function keepUnsaved(oldPages, page) {
  for (const old of oldPages) {
    for (const part of old.querySelectorAll("[data-keep]")) {
      const form = part.matches("form") ? part : part.querySelector("form");
      const next = page.querySelector(`[data-keep="${CSS.escape(part.dataset.keep)}"]`);
      if (!next) continue;
      const newer = Number(part.dataset.revision) > Number(next.dataset.revision);
      if (!form?.dataset.dirty && !form?.dataset.saving && !newer) continue;
      const focused = part.contains(document.activeElement) ? document.activeElement : null;
      const cursor = typeof focused?.selectionStart === "number" ? [focused.selectionStart, focused.selectionEnd] : null;
      next.replaceWith(part);
      focused?.focus({ preventScroll: true });
      if (cursor) focused.setSelectionRange(...cursor);
    }
  }
}

// Text typed in a text area or text box (the search of Knowledge, which redraws itself while a source syncs) goes
// to the same field on the new page when that one is empty, with the focus and cursor if it had them. Not text that
// cannot be a draft: a read-only field, or a guarded form with nothing unsaved (saved, or as drawn), whose new page
// shows what the server has now (an invitation sent, the default look restored, single sign-on removed), or words already
// searched (data-again, data-asked), which the new page has while its address has them (not after Back). A draft put
// back leaves its form unsaved, so leaving still asks and the next redraw keeps it too.
const TYPED = "textarea, input:not([type]), input[type=text], input[type=search], input[type=url], input[type=email], input[type=tel]";
const searched = (field) => field.value.trim() === (field.dataset.asked ?? field.dataset.again)?.trim();
const isDraft = (field) => field.value && !field.readOnly && !field.disabled && !inSavedForm(field) && !searched(field);
function keepDrafts(oldPages, page) {
  for (const old of oldPages) {
    for (const field of old.querySelectorAll(TYPED)) {
      const next = isDraft(field) ? counterpart(field, old, page) : null;
      if (!next || next.value) continue;
      next.value = field.value;
      markUnsaved(next);
      if (document.activeElement !== field) continue;
      next.focus({ preventScroll: true });
      // An e-mail box has no cursor position.
      if (field.selectionStart !== null) next.setSelectionRange(field.selectionStart, field.selectionEnd);
    }
  }
}

// A search or a period that is part of the page's address (data-again) opens the page again as another route: the same control
// of the new page takes the focus. In a search (data-again: the words it was drawn with, or looked for since) who goes on
// typing does so there, with what was typed since and the cursor. (The Inbox does this by itself, views/inbox.js.)
function keepAgain(oldPages, page) {
  const el = document.activeElement;
  const old = el?.matches("[data-again]") && oldPages.find((p) => p.contains(el));
  const next = old && counterpart(el, old, page);
  if (!next) return;
  const typed = el.matches("input");
  // Nothing typed since then, and the address has other words (Back): those.
  if (typed && (!searched(el) || el.value.trim() === next.dataset.again)) next.value = el.value;
  if (take(next) && typed) next.setSelectionRange(el.selectionStart, el.selectionEnd, el.selectionDirection);
}

// Nor the keyboard focus: a dialog that refreshes its page when it closes (Quick setup, Answers) gives it back to the
// button that opened it, which would then go with the old page. The same control on the new page takes it (a toggle:
// the one with its data-focus-key); when that one is gone or switched off (Sync while the sync runs, a row deleted),
// the nearest one of the same row, else the page's title.
const FOCUSABLE = "a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex='-1'])";
function keepFocus(oldPages, page) {
  const el = document.activeElement;
  const old = oldPages.find((p) => p !== el && p.contains(el));
  if (!old || take(counterpart(el, old, page))) return;
  const row = el.closest(ROWS);
  const rows = (root) => [...root.querySelectorAll(ROWS)].filter((r) => rowName(r) === rowName(el));
  const next = row && rows(page)[rows(old).indexOf(row)];
  if (next) {
    // In the same cell (other cells may gain or lose controls, such as a status's details): a control the cell did not
    // have, which took its place (Enable for Disable, while the button before it may have gone), then the same place,
    // one before, one after, two before…; then the rest of the row. A row outside a table is one cell.
    const cell = row.matches("tr") ? el.closest("td, th") : row;
    const before = [...cell.querySelectorAll(FOCUSABLE)];
    const known = new Set(before.map(identity));
    const at = before.indexOf(el);
    const nearest = [...((cell === row ? next : next.cells[cell.cellIndex])?.querySelectorAll(FOCUSABLE) ?? [])]
      .map((c, i) => [(known.has(identity(c)) ? 1e3 : 0) + Math.abs(i - at) * 2 - (i < at ? 1 : 0), c])
      .sort((a, b) => a[0] - b[0])
      .map(([, c]) => c);
    if (nearest.some(take) || [...next.querySelectorAll(FOCUSABLE)].some(take)) return;
  }
  const title = page.querySelector("#page-title");
  title.tabIndex = -1;
  take(title);
}

function render(error) {
  if (!signedInHere()) {
    stopWaiting();
    closeNav();
    app.replaceChildren(loginView(error));
    return;
  }
  if (!me) {
    signedIn().catch((err) => {
      const handedOver = !!sessionStorage.getItem(KEY) && err.status === 401;
      sessionStorage.removeItem(KEY);
      useSession(null);
      // A copy of a tab whose sign-in moved into the browser's cookie (the new console was tried): it goes on there.
      if (handedOver) return void findSession(sessionEnded());
      // The tab's session ended meanwhile (it expired or was revoked): sign in again, without an error. A busy server never
      // leads here: signedIn waits for it.
      render(err?.status === 401 ? sessionEnded() : errorText(err));
    });
    return;
  }
  shownView = null;
  const item = (id) => h("button", { class: "nav-item", type: "button", "data-view": id, onclick: () => {
    // Picking the page already open fires no hashchange, so close the drawer here.
    if (location.hash === `#/${id}`) closeNav(document.querySelector("main"));
    else location.hash = `#/${id}`;
  } }, icon(VIEWS[id].icon ?? id), h("span", { text: VIEWS[id].title }));
  const groups = GROUPS()
    .map(([label, ids]) => [label, ids.filter((id) => VIEWS[id] && allowed(VIEWS[id].perm))])
    .filter(([, ids]) => ids.length)
    .map(([label, ids]) => h("div", { class: "nav-group", role: "group", "aria-label": label ?? undefined }, label ? h("div", { class: "nav-label", "aria-hidden": "true", text: label }) : null, ids.map(item)));
  // The provider's staff: their customers are in the provider's console, first here as they are first there. With a
  // sign-in that cannot move, that console is another tab's, and the entry says so before the click.
  const customers =
    me.providerConsole === "own-sign-in"
      ? h(
          "a",
          { class: "nav-item", href: PROVIDER_CONSOLE, target: "_blank", rel: "noopener", "aria-labelledby": "nav-customers", "aria-describedby": "nav-customers-where" },
          icon("teams"),
          h("span", {}, h("span", { id: "nav-customers", text: tx("Customers") }), h("span", { id: "nav-customers-where", class: "small muted", style: "display:block", text: tx("Opens in another tab, with a sign-in of its own.") })),
        )
      : me.providerConsole
        ? h("button", { class: "nav-item", type: "button", onclick: openProviderConsole }, icon("teams"), h("span", { text: tx("Customers") }))
        : null;
  // A key shows its name, a key icon and "Key · Owner" (on hover "Admin key · Owner"), so it does not read like a person;
  // the short word keeps it on one line in Italian too.
  const isKey = me.type === "api_key";
  // A person by their name (their e-mail address when the account has none; on hover always).
  const who = isKey ? (me.name ?? "—") : (me.name?.trim() || me.email || "—");
  // An operator of the provider by their platform role alone: their base role (always Viewer) says nothing true, and the
  // provider's own organization is the only one they are in. A «·» goes to the next line with its word, never left at a
  // line's end.
  const role = isKey ? `${tx("Key")} ·\u00a0${roleName(me.role)}` : me.platformRole ? platformRoleName(me.platformRole) : roleName(me.role);
  // The organization open now (1.0.51), always in view under the person's name; not the name the installation's first
  // setup gave it («Default»), which tells nobody anything until the organization is named (the server says which).
  const org = me.platformRole || me.tenantNameFromSetup ? "" : me.tenantName || "";
  const said = isKey ? `${tx("Admin key")} · ${roleName(me.role)}` : role;
  const roleLine = (org ? `${said} · ${org}` : said).replace("\u00a0", " ");
  // Offered once the server says the new console can take this sign-in (CONSOLE_PREVIEW). On the browser's own session,
  // which both consoles share, it is the way back instead, always in sight beside «Help»: the new console's menu opens this
  // one for the pages it does not have yet.
  const tryNew = h("button", { class: "btn ghost", type: "button", hidden: true, onclick: tryNewConsole }, icon("external"), tx("Try the new console"));
  newConsoleOffered().then((offered) => {
    if (offered && cookieSession()) document.querySelector(".side .help-entry")?.append(h("button", { class: "nav-item", type: "button", title: tx("Back to the new console"), onclick: tryNewConsole }, icon("back"), h("span", { text: tx("New console") })));
    else tryNew.hidden = !offered;
  }, () => {});
  const openNav = () => {
    document.body.classList.add("nav-open");
    document.querySelector(".mobilebar .btn")?.setAttribute("aria-expanded", "true");
    behindNav(true);
    (document.querySelector(".nav [aria-current=page]") ?? document.querySelector(".nav-item"))?.focus();
    // A phone's Back closes it, where the browser tells the page of it, instead of leaving the page.
    navBack = "CloseWatcher" in window ? new CloseWatcher() : null;
    if (navBack) navBack.onclose = () => closeNav(document.querySelector(".mobilebar .btn"));
  };
  app.replaceChildren(
    skipLink("main"),
    h(
      "div",
      { class: "layout" },
      // The landmark is the column: the menu's edge (lib/side.js) stands in it beside the menu.
      h("aside", { class: "side-col", "aria-label": tx("Menu") }, h(
        "div",
        { class: "side" },
        brand(tx("Admin console")),
        h("nav", { class: "nav" }, customers ? h("div", { class: "nav-group" }, customers) : null, groups),
        // «Help» (lib/help.js) and the account after the pages, at the menu's foot where there is room to spare (look.css).
        h("div", { class: "side-foot" }, h(
          "details",
          { class: "account" },
          h(
            "summary",
            // The card grows with a long name or role; its tip has the e-mail beside a person's name.
            { class: "who", title: `${!isKey && me.email && me.email !== who ? `${who} · ${me.email}` : who}\n${roleLine}` },
            isKey ? h("span", { class: "avatar" }, icon("key")) : h("span", { class: "avatar", text: who.trim().charAt(0) || "?" }),
            // The state for visitors («Away») is said on the role's line and the organization has its own, so the card is
            // as tall in both states.
            h("span", { class: "who-text" },
              keeps("span", { class: "name" }, who), icon("chevron"),
              keeps("span", { class: "role", dir: "auto" }, role, me.type === "user" ? awayMark() : null),
              org ? keeps("span", { class: "place", dir: "auto" }, org) : null),
          ),
          h(
            "div",
            { class: "account-menu" },
            h("p", { class: "account-who" }, h("b", { text: who }), h("span", { text: roleLine })),
            organizations(),
            field(tx("Language"), langSelect()),
            field(tx("Theme"), themeSelect()),
            isPerson()
              ? h("button", { class: "btn ghost", type: "button", onclick: () => (document.querySelector("details.account")?.removeAttribute("open"), (location.hash = "#/account")) }, icon("account"), tx("My account"))
              : null,
            tryNew,
            // For those who can make API keys (and the keys themselves): to others it is a developer's page.
            isKey || allowed("security:manage") ? h("a", { class: "btn ghost", href: "/openapi.json", target: "_blank", rel: "noopener" }, icon("external"), tx("API reference (OpenAPI)")) : null,
            h("button", { class: "btn ghost", type: "button", onclick: signOut }, icon("signout"), tx("Sign out")),
            supportLine(),
            serverVersion(),
          ),
        )),
      )),
      h("div", { class: "backdrop", onclick: () => closeNav(document.querySelector(".mobilebar .btn")) }),
      h(
        "div",
        { style: "min-width:0" },
        h("div", { class: "mobilebar" }, h("button", { class: "btn ghost", type: "button", "aria-label": tx("Menu"), "aria-expanded": "false", onclick: openNav }, icon("menu")), brand()),
        h("main", { id: "main", tabindex: "-1" }),
      ),
    ),
  );
  drawFrame();
  // Drawn again under the open drawer (another language): the drawer is this one now.
  if (document.body.classList.contains("nav-open")) closeNav(), openNav();
  // The bar's height, for what stays in sight under it on a phone (inbox.css: an open request's row). Kept while the bar
  // is hidden (a wider window), so it is right at once when the window narrows again.
  const bar = document.querySelector(".mobilebar");
  if (bar && typeof ResizeObserver === "function")
    new ResizeObserver(() => bar.offsetHeight && document.documentElement.style.setProperty("--mobilebar-h", `${bar.offsetHeight}px`)).observe(bar);
  watchWaiting();
  // The help panel's buttons and the notice of what changed in the version installed (lib/help.js).
  mountHelp();
  // The side menu's edge to pull and the button that folds it (lib/side.js).
  mountSide();
  // The offer of a newer console, in the menu's foot and in a phone's bar (lib/update.js).
  mountUpdate();
  // The side menu moves with the page, when the window is shorter than it (lib/menu.js).
  mountMenu();
  // This person's alerts on this computer, registered again with this sign-in when on (1.0.55).
  void resumeAlerts();
  route();
}

/**
 * The other organizations the same e-mail and password opened at sign-in (1.0.51): switching signs out and opens the
 * sign-in page with the e-mail and that organization chosen. Nothing shows with only one.
 */
function organizations() {
  if (me.type === "user" && !me.tenantNameFromSetup) learnOrganizationName(me.email ?? "", me.tenantId, me.tenantName);
  const all = me.type === "user" ? knownOrganizations(me.email ?? "") : [];
  const others = all.filter((o) => o.id !== me.tenantId);
  if (!others.length) return null;
  return h(
    "div",
    { class: "orgs", style: "display:grid;gap:2px" },
    h("div", { class: "small muted", text: tx("Switch organization") }),
    ...others.map((o) =>
      h("button", {
        class: "btn ghost",
        type: "button",
        dir: "auto",
        text: organizationName(o),
        title: tx("Sign out and sign in to {0}", organizationName(o)),
        onclick: () => {
          signInTo(me.email ?? "", { id: o.id, name: o.name });
          signOut();
        },
      }),
    ),
  );
}

/** The server version the console was opened with, for support requests (lib/update.js reads it once at load). */
function serverVersion() {
  const line = h("div", { class: "small muted" });
  consoleVersion().then((v) => v && line.replaceChildren(tx("Server version {0}", v)));
  return line;
}

/** The page behind the open drawer is out of reach, of Tab and of screen readers. */
const behindNav = (on) => document.querySelectorAll("#app > :not(.layout), .layout > :not(.side-col, .backdrop)").forEach((el) => el.toggleAttribute("inert", on));
let navBack = null;
// In a window made wider the menu is beside the page again.
matchMedia("(min-width: 901px)").addEventListener("change", (e) => e.matches && closeNav());

// Closes the menu drawer if it is open and moves focus to `focusTo`, so keyboard users are not left
// inside a hidden drawer.
function closeNav(focusTo) {
  if (!document.body.classList.contains("nav-open")) return;
  document.body.classList.remove("nav-open");
  document.querySelector(".mobilebar .btn")?.setAttribute("aria-expanded", "false");
  behindNav(false);
  navBack?.destroy();
  navBack = null;
  focusTo?.focus({ preventScroll: true });
}

// Whether the pointer or the keys lead, for the focus ring (admin.css): a key that moves or acts brings the ring back; one
// that does neither (Shift, a screenshot's keys) leaves it as it is. A letter chooses in a list, which may ask to confirm.
const KEYS_THAT_MOVE = /^(Tab|Enter|Escape| |Arrow\w+|Home|End|Page(Up|Down)|F6)$/;
const leads = (e) => KEYS_THAT_MOVE.test(e.key) || (e.key?.length === 1 && !e.ctrlKey && !e.metaKey && !!e.target.matches?.("select"));
addEventListener("pointerdown", () => document.documentElement.toggleAttribute("data-pointer", true), true);
addEventListener("keydown", (e) => leads(e) && document.documentElement.toggleAttribute("data-pointer", false), true);

// Escape or a click elsewhere closes the menu drawer and the account menu.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  closeNav(document.querySelector(".mobilebar .btn"));
  const account = document.querySelector("details.account[open]");
  // The focus that was on one of its entries is back on its button.
  if (account?.contains(document.activeElement)) account.querySelector("summary").focus();
  account?.removeAttribute("open");
});
document.addEventListener("click", (e) => {
  const open = document.querySelector("details.account[open]");
  if (!open || open.contains(e.target)) return;
  open.removeAttribute("open");
  focusBack(open, open.querySelector("summary"));
});
/**
 * What pages call to be drawn again (lib/nav.js). While the question about leaving is open the address is already that of
 * the page one may go to: nothing is drawn until the answer. Who stays has the page on screen drawn again; who leaves gets
 * the other one. Who asks gets an answer at once (it may be a save, and the question waits for the saves), with `drawn`,
 * which resolves once that is done.
 */
let wanted = null;
const drawAgain = async () => {
  if (!leaving) return route();
  wanted ??= leaving
    .catch(() => false)
    .then(async (left) => {
      wanted = null;
      if (!left) await (await drawAgain())?.drawn;
    });
  return { drawn: wanted };
};
registerShell({ route: drawAgain, render });
startTips();
keepPage();
// A server upgraded while this tab is open: a line offers to reload (never by itself, and asking about unsaved changes).
watchVersion();
foldRows();
// Leaving a page (the menu, Back) with unsaved changes asks first; staying puts the address back.
let leaving = null;
/** The page on screen while another one is read: its address and its view. */
let before = null;
/**
 * Asks about leaving for the address just opened: true to go there. Staying puts the address of the page on screen in its
 * place first: `back`, or `before` when the page of `back` was still being read, which is then given up.
 */
const askLeave = (back) => {
  leaving = mayLeave()
    .then((ok) => {
      if (ok) return ok;
      history.pushState(null, "", before?.address ?? back);
      // The words of a search given up with it are still to be searched.
      for (const field of document.querySelectorAll("[data-asked]")) delete field.dataset.asked;
      if (before) {
        shownView = before.view;
        void route();
      }
      return ok;
    })
    .finally(() => (leaving = null));
  return leaving;
};
/** The page an address names, without its filters. */
const pageOf = (url) => (url.split("#")[1] ?? "").split("?")[0];
window.addEventListener("hashchange", async (e) => {
  // A set-password link opened in a tab that already shows the console (signed in or not).
  if (location.hash.startsWith("#/set-password?")) {
    if (await askLeave(e.oldURL)) void setPasswordView();
    return;
  }
  if (!me) return;
  // The console still shows, but its sign-in ended ("Sign in again" closed): the page stays, with the dialogs on it, and
  // the dialog comes back; once signed in, the console goes where they were going.
  if (!signedInHere()) {
    e.stopImmediatePropagation();
    const to = location.hash;
    history.pushState(null, "", e.oldURL);
    askToSignInAgain(to);
    return;
  }
  // Another change (Back, Forward) while the question is open: that answer decides.
  if (leaving) return;
  // Before the question: what a save made on the way out says is told on the next page.
  if (pageOf(e.oldURL) !== pageOf(location.href)) leaveToast();
  if (!(await askLeave(e.oldURL))) return;
  // Dialogs kept open for the question belong to the page being left.
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
  before ??= { address: e.oldURL, view: shownView };
  route();
});
if (location.hash.startsWith("#/login")) finishSso().then((error) => error !== undefined && render(error || undefined), (err) => render(errorText(err)));
// A set-password link opens its own page, signed in or not (it is for one person's account).
else if (location.hash.startsWith("#/set-password")) void setPasswordView();
else {
  render();
  // Nothing signed in in this tab: the browser's console session, where the server offers it (CONSOLE_PREVIEW).
  if (!sessionStorage.getItem(KEY)) void findSession();
}

