// ------------------------------------------------------------------ inbox (live handoffs)
import { allowed, me } from "../lib/auth.js";
import { plural, tx } from "../lib/i18n.js";
import { announce, api, busy, busySubmit, confirmAction, errorText, field, fmtDate, fmtElapsed, fmtNumber, guardUnsaved, h, maskedText, notice, present, safely, showError } from "../lib/ui.js";
import { refreshLater, route } from "../lib/nav.js";
import { alertSettings, checkWaitingNow, chime, saveAlertSettings } from "../lib/waiting.js";
import { correctButton } from "./answers.js";
import { attachmentThumbs, endedBadge, endedText, messageBody, runTraces, traceButton, waitedSince, waitedText, waitState } from "./conversations.js";
import { outsideHoursBanner } from "./hours.js";
import { addressText, channelName } from "./channels.js";

const INBOX_TABS = [
  ["waiting", tx("Waiting")],
  ["active", tx("Active")],
  ["mine", tx("Mine")],
  ["resolved", tx("Resolved")],
];

/** Conversations per request (the API takes up to 200). */
const PAGE = 100;

/** Why no draft could be written (409 `details.reason`). */
const DRAFT_PROBLEMS = () => ({
  no_model: tx("Drafting needs a language model: connect one under AI models."),
  no_visitor_message: tx("The visitor has not written anything yet."),
  no_new_visitor_message: tx("The visitor has not written since the team's last reply."),
  draft_failed: tx("The model did not return a draft. Try again, or check the model under AI models."),
});

/** Who asked: an anonymous visitor gets a readable label with a short id hint. */
/** What the visitor left with the leave-a-contact form (1.0.49): e-mail and phone as links, then their message. */
function contactLine(k, channel = null) {
  // Left on a channel (1.0.51): no e-mail or phone, the chat is the way back.
  if (channel && !k.email && !k.phone) return h("div", { class: "small", dir: "auto", text: tx("Request left on {0}: reply in this chat.", channelName(channel.provider)) });
  const parts = [
    k.email ? h("a", { href: `mailto:${k.email}`, dir: "ltr", text: k.email }) : null,
    k.phone ? h("a", { href: `tel:${k.phone.replace(/[^\d+]/g, "")}`, dir: "ltr", text: k.phone }) : null,
  ].filter(Boolean);
  return h(
    "div",
    { class: "small", dir: "auto" },
    `${tx("Contact left by the visitor:")} `,
    ...parts.flatMap((a, i) => (i ? [" · ", a] : [a])),
    k.message ? h("div", { class: "muted", dir: "auto", style: "white-space:pre-line", text: k.message }) : null,
  );
}
/** Who asked: a person on a channel by the channel, an anonymous visitor with a short id hint. */
const subjectText = (c) =>
  c.channel ? tx("Person on {0}", channelName(c.channel.provider)) : c.subjectKind === "anonymous" ? tx("Anonymous visitor ({0})", c.subjectId.replace(/^anon:/, "").slice(0, 6)) : c.subjectId.slice(0, 40);

/** Whether a reply sent now reaches the person: their last message is less than the provider's window ago. */
const windowOpen = (w) => !!w.closesAt && Date.parse(w.closesAt) > Date.now();

/** Why a text to a person on a channel was not delivered, from its `error`. */
const failedText = (o) =>
  o.error === "expired"
    ? tx("Not delivered: the person did not write again in time, so it was never sent.")
    : o.error === "opted_out"
      ? tx("Not delivered: the person wrote STOP. Nothing is sent until they write again.")
      : tx("Not delivered: the channel refused it ({0}).", o.error || tx("no reason given"));

// The name visitors see, remembered per account in this browser. Never prefilled with an API key's label.
const nameKey = () => `m-ai-a-admin-visitor-name:${me?.id ?? ""}`;
function visitorName() {
  try {
    const saved = localStorage.getItem(nameKey());
    if (saved !== null) return saved;
  } catch {}
  return me?.type === "user" ? (me.name ?? "") : "";
}
function rememberName(value) {
  try { localStorage.setItem(nameKey(), value); } catch {}
}

/** Sound and browser notification for new requests, chosen per browser; both off at first. */
function alertsBox() {
  const s = alertSettings();
  const supported = "Notification" in window;
  const note = h("span", { class: "small muted", "aria-live": "polite" });
  const sound = h("input", { type: "checkbox", checked: s.sound });
  const notify = h("input", { type: "checkbox", checked: s.notify && supported && Notification.permission === "granted", disabled: !supported });
  sound.onchange = () => {
    saveAlertSettings({ sound: sound.checked });
    // A sample now, which also lets the browser play sounds later.
    if (sound.checked) chime();
  };
  notify.onchange = async () => {
    note.textContent = "";
    if (!notify.checked) return saveAlertSettings({ notify: false });
    // The browser asks the person only now, after their click.
    const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (permission !== "granted") {
      notify.checked = false;
      saveAlertSettings({ notify: false });
      note.textContent = tx("The browser blocks notifications for this site: allow them in the browser's site settings, then turn this on again.");
      return;
    }
    saveAlertSettings({ notify: true });
  };
  if (!supported) note.textContent = tx("This browser cannot show notifications.");
  return h(
    "div",
    { class: "row small", style: "margin:-4px 0 12px;gap:16px;flex-wrap:wrap" },
    h("label", { class: "check" }, sound, tx("Sound when a visitor starts waiting")),
    h("label", { class: "check" }, notify, tx("Browser notification when a visitor starts waiting")),
    h("span", { class: "small muted", text: tx("Only in this browser, while the console is open in a tab.") }),
    note,
  );
}

export async function inbox(main) {
  const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const tab = params.get("tab") ?? "waiting";
  const openId = params.get("c");
  const go = (t, c) => (location.hash = `#/inbox?tab=${t}${c ? `&c=${encodeURIComponent(c)}` : ""}`);
  // Waiting: whoever has waited longest comes first (the server's order, page after page).
  const query = tab === "mine" ? "handoff=active&assignee=me" : tab === "waiting" ? "handoff=waiting&sort=waiting_oldest" : `handoff=${tab}`;
  const fetchPage = (after) => api("GET", `/conversations?limit=${PAGE}&${query}${after ? `&cursor=${encodeURIComponent(after)}` : ""}`);
  // Outside the operator hours, a line above the list (only for roles that may read them; none from an older server).
  const [first, hoursView] = await Promise.all([fetchPage(), allowed("config:read") ? api("GET", "/operator-hours").catch(() => null) : null]);
  let items = first.items;
  let cursor = first.nextCursor;
  const canReply = allowed("conversations:reply");

  // The list is updated in place: an item keeps its element, so the one with the focus keeps it.
  const list = h("div", { class: "inbox-list" });
  const nodes = new Map();
  const empty = h("p", { class: "muted small", style: "padding:8px", text: tab === "waiting" ? tx("Nobody is waiting. Handoffs appear here as soon as a visitor asks for a person.") : tx("Nothing here.") });
  const more = h("button", { class: "btn", type: "button", style: "margin:6px", text: tx("Load more"), hidden: true });
  const itemOf = (c) => {
    let el = nodes.get(c.id);
    if (!el) {
      el = h("button", { class: "inbox-item", type: "button", onclick: () => go(tab, c.id) });
      nodes.set(c.id, el);
    }
    el.classList.toggle("current", c.id === openId);
    if (c.id === openId) el.setAttribute("aria-current", "true");
    else el.removeAttribute("aria-current");
    // In Waiting, how long the request has waited (see waitedSince); elsewhere, the last activity.
    // Elsewhere also how long the visitor waited, and a request that ended without a person (1.0.47).
    const since = tab === "waiting" && c.waitingSince ? waitedSince(c) : null;
    const when = since ? [tx("waiting for {0}", fmtElapsed(Date.now() - Date.parse(since)))] : [waitedText(c), fmtDate(c.updatedAt)].filter(Boolean);
    const ended = since ? null : endedText(c);
    const key = JSON.stringify([c.title, c.handoffReason, c.subjectId, c.mode, c.assignee?.name, when, ended, !!c.handoffOutsideHours, !!c.handoffContact, c.channel?.provider ?? null]);
    if (el.dataset.key !== key) {
      el.dataset.key = key;
      el.replaceChildren(
        h("strong", { dir: "auto", text: maskedText(c.title) || tx("(untitled)") }),
        h("span", { class: "small muted", dir: "auto", title: c.subjectId, text: c.handoffReason ? maskedText(c.handoffReason) : subjectText(c) }),
        h(
          "span",
          { class: "small muted", title: since ? fmtDate(since) : "" },
          c.mode === "human" ? h("span", { class: "badge ok", text: c.assignee?.name ?? tx("person") }) : null,
          ended ? h("span", { class: endedBadge(c), text: ended }) : null,
          // Recorded outside the operator hours: the visitor was told when the team is back.
          c.handoffOutsideHours ? [ended || c.mode === "human" ? " " : null, h("span", { class: "badge", text: tx("Left outside hours") })] : null,
          // The visitor left an e-mail or a phone with the leave-a-contact form (1.0.49): the team gets back to them.
          c.handoffContact ? [" ", h("span", { class: "badge", text: c.channel && !c.handoffContact.email && !c.handoffContact.phone ? tx("Request left") : tx("Contact left") })] : null,
          // A person on a channel (1.0.51), when the line above shows their request instead: replies go to them there.
          c.channel && c.handoffReason ? [" ", h("span", { class: "badge", text: channelName(c.channel.provider) })] : null,
          // Each part kept on one line («waited 2 min», the date): a narrow list breaks only between them.
          ...when.flatMap((t, i) => [i ? " · " : " ", h("span", { style: "white-space:nowrap", text: t })]),
        ),
      );
    }
    return el;
  };
  const drawList = () => {
    const focused = [...nodes].find(([, el]) => el === document.activeElement)?.[0];
    const wanted = items.map(itemOf);
    for (const [id, el] of nodes) {
      if (!items.some((c) => c.id === id)) {
        el.remove();
        nodes.delete(id);
      }
    }
    // Moves only the items that are out of place.
    let at = list.firstChild;
    for (const el of wanted) {
      if (el === at) at = at.nextSibling;
      else list.insertBefore(el, at);
    }
    if (items.length) empty.remove();
    else list.append(empty);
    more.hidden = !cursor;
    // An item that had to move loses the focus: give it back.
    if (focused && nodes.has(focused) && document.activeElement !== nodes.get(focused)) nodes.get(focused).focus({ preventScroll: true });
  };
  more.onclick = safely(async () => {
    const page = await fetchPage(cursor);
    const known = new Set(items.map((c) => c.id));
    items = [...items, ...page.items.filter((c) => !known.has(c.id))];
    cursor = page.nextCursor;
    drawList();
  });
  drawList();
  const pane = h("div", { class: "inbox-pane card" });
  main.append(
    ...present(outsideHoursBanner(hoursView)),
    h("div", { class: "row", style: "margin-bottom:12px" }, INBOX_TABS.map(([t, label]) => h("button", { class: `btn${t === tab ? " primary" : ""}`, type: "button", "aria-pressed": String(t === tab), text: label, onclick: () => go(t) }))),
    alertsBox(),
    h("div", { class: "inbox" }, h("div", { class: "card", style: "padding:6px" }, list, more), pane),
  );

  let conv = null;
  if (!openId) pane.append(h("p", { class: "muted", text: tx("Choose a conversation.") }));
  else {
    conv = await api("GET", `/conversations/${encodeURIComponent(openId)}`);
    // After taking over or handing back, follow the conversation to the tab it now belongs to.
    await conversationPane(pane, openId, conv, canReply, (next) => go(next ?? tab, openId));
  }

  // Refresh the queue while the page is open, without redrawing what someone is using.
  const stateOf = (c) => JSON.stringify([c.mode ?? null, c.assignee?.id ?? null, c.assignee?.name ?? null, c.handoffRequestedAt ?? null, c.handoffResolvedAt ?? null, c.handoffReleasedAt ?? null, c.handoffEnded ?? null]);
  let stale = null;
  const tick = async () => {
    if (!list.isConnected) return;
    try {
      // The pages loaded so far, again: new requests come in, handled ones leave.
      const pages = Math.max(1, Math.ceil(items.length / PAGE));
      const fresh = [];
      let next = null;
      for (let i = 0; i < pages; i++) {
        const page = await fetchPage(next);
        fresh.push(...page.items);
        next = page.nextCursor;
        if (!next) break;
      }
      if (!list.isConnected) return;
      const known = new Set(items.map((c) => c.id));
      const added = fresh.filter((c) => !known.has(c.id)).length;
      items = fresh;
      cursor = next;
      drawList();
      if (added) announce(plural(added, tx("{0} new conversation in this list.", fmtNumber(added)), tx("{0} new conversations in this list.", fmtNumber(added))));
      // The open conversation was taken over, handed back or resolved elsewhere: show it again, or offer to
      // while someone is working in the page (typing a reply, say).
      if (conv && !stale) {
        const now = await api("GET", `/conversations/${encodeURIComponent(openId)}`);
        if (stateOf(now) !== stateOf(conv)) {
          const active = document.activeElement;
          if (!active || active === document.body || active === main || !main.contains(active)) return route();
          // Ended without a person (1.0.47): a reply still reaches the visitor while their chat is open.
          const ended = now.handoffEnded !== conv.handoffEnded && endedText(now);
          const said = ended ? tx("The request ended meanwhile without a person. A reply still reaches the visitor while their chat is open.") : tx("This conversation changed meanwhile: someone took it over, handed it back or resolved it.");
          stale = h("div", { class: "notice warn row", role: "status" }, h("span", { text: said }), h("button", { class: "btn", type: "button", text: tx("Show the latest"), onclick: () => route() }));
          pane.prepend(stale);
        }
      }
    } catch {
      // Tried again at the next refresh.
    }
    refreshLater(tick, 8000);
  };
  refreshLater(tick, 8000);
}

async function conversationPane(pane, id, conv, canReply, refresh) {
  const thread = h("div", { class: "inbox-thread" });
  const header = h("div", { class: "top", style: "margin-bottom:8px" });
  const state = conv;
  let lastCount = -1;
  // A channel conversation (1.0.51): the person's address, the provider's reply window (WhatsApp: 24 hours after
  // their last message) and what became of each text sent, so a reply's fate shows before and after it is written.
  const provider = state?.channel?.provider ?? null;
  let chan = null;
  // The channel state is read again until then (a reply's text is queued just after it), and while texts are kept or being sent.
  let chanUntil = 0;
  const chanHead = h("div", { class: "small chan-head", dir: "auto" });
  const windowNote = h("div", { "aria-live": "polite" });
  const sendHint = h("span", { class: "small muted" });
  // Each reply's delivery line, by message id, filled from the channel state.
  const slots = new Map();
  const hintText = () => {
    // A closed reply window is said once, in the box above the reply field.
    if (provider && chan?.window && !windowOpen(chan.window)) return tx("Ctrl+Enter to send.");
    if (provider) return tx("Ctrl+Enter to send. The person gets your reply on {0}.", channelName(provider));
    // A visitor who no longer waits (the request ended) follows the conversation only while their chat is open.
    return conv.handoffEnded ? tx("Ctrl+Enter to send. The visitor sees it only if they still have the chat open.") : tx("Ctrl+Enter to send. The visitor sees your reply instantly.");
  };
  const withdraw = (o) =>
    h("button", {
      class: "btn",
      type: "button",
      text: tx("Withdraw reply"),
      onclick: (e) =>
        busy(e.currentTarget, async () => {
          if (!(await confirmAction(tx("Withdraw this reply? It is not sent, even if the person writes again."), tx("Withdraw reply"), { danger: false }))) return;
          try {
            await api("POST", `/conversations/${id}/channel/outgoing/${o.id}/cancel`);
          } catch (err) {
            // Sent or expired meanwhile: the line below shows which.
            if (err.code !== "conflict") showError(errorText(err));
          }
          await loadChannel();
        }),
    });
  /** One reply's delivery, from the texts that carry it (a long reply goes in several). Nothing once all are sent. */
  const delivery = (items) => {
    const of = (st) => items.filter((o) => o.state === st);
    const failed = of("failed");
    if (failed.length) return h("div", { class: "delivery bad", role: "status", text: failedText(failed[0]) });
    const kept = of("kept");
    if (kept.length) {
      const until = kept.map((o) => o.expiresAt).filter(Boolean).sort()[0];
      return h(
        "div",
        { class: "delivery warn", role: "status" },
        h("span", { text: until ? tx("Not delivered: the reply window had closed. It is sent if the person writes again by {0}.", fmtDate(until)) : tx("Not delivered: the reply window had closed. It is sent if the person writes again.") }),
        canReply ? kept.map(withdraw).slice(0, 1) : null,
      );
    }
    if (of("waiting").length) return h("div", { class: "delivery muted", text: tx("Sending…") });
    if (of("cancelled").length === items.length) return h("div", { class: "delivery muted", text: tx("Withdrawn: not sent.") });
    return null;
  };
  const drawChannel = () => {
    if (!chan) return;
    const t = chan.thread;
    // Replies (the team's or the assistant's), not texts: a long reply goes in several, and the server's own lines are not counted.
    const kept = new Set(chan.items.filter((o) => o.state === "kept" && o.messageId).map((o) => o.messageId)).size;
    chanHead.replaceChildren(
      ...present(
        h("div", { class: "muted", text: [channelName(t.provider), addressText(t.provider, t.address), t.displayName].filter(Boolean).join(" · ") }),
        kept ? h("div", { class: "warn", text: plural(kept, tx("{0} reply waits for the person to write again.", fmtNumber(kept)), tx("{0} replies wait for the person to write again.", fmtNumber(kept))) }) : null,
        chan.failed ? h("div", { class: "bad", text: tx("Texts not delivered: {0}", fmtNumber(chan.failed)) }) : null,
      ),
    );
    const w = chan.window;
    const name = channelName(t.provider);
    windowNote.replaceChildren(
      ...present(
        w && !windowOpen(w)
          ? h("div", {
              class: "notice warn",
              role: "status",
              text: w.closesAt
                ? tx("Not delivered if you reply now: {0} takes replies only within {1} hours of the person's last message ({2}). Your reply is kept and sent if they write again.", name, fmtNumber(w.hours), fmtDate(Date.parse(w.closesAt) - w.hours * 3_600_000))
                : tx("Not delivered if you reply now: {0} takes replies only within {1} hours of the person's last message. Your reply is kept and sent if they write.", name, fmtNumber(w.hours)),
            })
          : null,
        w && windowOpen(w) ? h("p", { class: "small muted", style: "margin:0 0 6px", text: tx("Replies reach the person on {0} until {1}, {2} hours after their last message.", name, fmtDate(w.closesAt), fmtNumber(w.hours)) }) : null,
      ),
    );
    sendHint.textContent = hintText();
    const byMessage = new Map();
    for (const o of chan.items) if (o.messageId) byMessage.set(o.messageId, [...(byMessage.get(o.messageId) ?? []), o]);
    // A delivery line under the last reply keeps the thread scrolled to its end, when it was there.
    const atEnd = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 40;
    for (const [mid, slot] of slots) slot.replaceChildren(...present(byMessage.has(mid) ? delivery(byMessage.get(mid)) : null));
    if (atEnd) thread.scrollTop = thread.scrollHeight;
  };
  const loadChannel = async () => {
    try {
      let page = await api("GET", `/conversations/${id}/channel?limit=200`);
      const items = [...page.items];
      // Oldest first: a long conversation's newest texts are on the later pages.
      for (let i = 0; page.nextCursor && i < 9; i++) {
        page = await api("GET", `/conversations/${id}/channel?limit=200&cursor=${page.nextCursor}`);
        items.push(...page.items);
      }
      if (!pane.isConnected) return;
      chan = { ...page, items };
    } catch {
      // Read again at the next refresh; the pane works without it.
    }
    drawChannel();
  };
  const draw = async () => {
    const msgs = await api("GET", `/conversations/${id}/messages?limit=200`);
    const changed = msgs.items.length !== lastCount;
    if (changed) {
      lastCount = msgs.items.length;
      const traces = await runTraces(id);
      slots.clear();
      thread.replaceChildren(
        ...msgs.items.map((m, i) => {
          const slot = provider && m.role !== "user" ? h("div") : null;
          if (slot) slots.set(m.id, slot);
          return h(
            "div",
            { class: `bubble ${m.role === "user" ? "visitor" : m.author ? "person" : "ai"}` },
            h("div", { class: "who" }, m.role === "user" ? tx("Visitor") : m.author ? m.author.name : tx("Assistant"), traceButton(traces.get(m.id)), correctButton(msgs.items, i, state?.assistantId, traces.get(m.id))),
            messageBody(m, traces.get(m.id)),
            attachmentThumbs(id, m),
            h("div", { class: "small muted", text: fmtDate(m.createdAt) }),
            slot,
          );
        }),
      );
      thread.scrollTop = thread.scrollHeight;
      chanUntil = Date.now() + 15_000;
    }
    if (!provider) return;
    if (changed || !chan || chan.kept || chan.waiting || Date.now() < chanUntil) await loadChannel();
    // The window closes with time alone.
    else drawChannel();
  };
  const act = async (fn, nextTab) => {
    try {
      // False: the person chose not to go on.
      if ((await fn()) === false) return;
      checkWaitingNow();
      refresh(nextTab);
      route();
    } catch (err) {
      showError(errorText(err));
    }
  };
  const human = state?.mode === "human";
  // Sent with take over and replies; empty lets the server choose (account name, team name).
  const nameInput = h("input", {
    value: visitorName(),
    maxlength: 80,
    style: "max-width:320px",
    placeholder: me?.type === "user" && me.name ? me.name : tx("The assistant's team name"),
    oninput: (e) => rememberName(e.target.value),
    // Enter here must not send the reply.
    onkeydown: (e) => e.key === "Enter" && e.preventDefault(),
  });
  const named = (body = {}) => {
    const displayName = nameInput.value.trim();
    return displayName ? { ...body, displayName } : body;
  };
  /**
   * Someone else is handling it (409 `already_handled`, with their name): asks before taking it from
   * them. True when taken over with `force`, false when the person chose not to; other errors are thrown.
   */
  const takeFromOther = async (err) => {
    const reason = err.details?.reason;
    if (err.status !== 409 || (reason && reason !== "already_handled")) throw err;
    let who = typeof err.details?.assignee === "string" ? err.details.assignee : null;
    // Older servers give no reason: read who has it.
    if (!who && !reason) who = (await api("GET", `/conversations/${id}`)).assignee?.name ?? null;
    if (!(await confirmAction(tx("{0} is already handling this conversation. Take it over anyway?", who || tx("Someone else")), tx("Take over anyway"), { danger: false }))) return false;
    await api("POST", `/conversations/${id}/assign`, named({ force: true }));
    return true;
  };
  const takeOver = async () => {
    try {
      await api("POST", `/conversations/${id}/assign`, named());
    } catch (err) {
      return takeFromOther(err);
    }
  };
  header.append(...present(
    h(
      "div",
      {},
      h("h2", { style: "margin:0", dir: "auto", text: maskedText(state?.title) || tx("Conversation") }),
      h("div", { class: "small muted", dir: "auto", title: state?.subjectId, text: state ? `${subjectText(state)}${state.handoffReason ? ` · ${maskedText(state.handoffReason)}` : ""}` : "" }),
      // The request's wait (1.0.47): so far and until when, or how it ended and how long the visitor waited.
      state && waitState(state) ? h("div", { class: "small muted", text: waitState(state) }) : null,
      state?.handoffContact ? contactLine(state.handoffContact, state.channel) : null,
      provider ? chanHead : null,
      // Who may not reply still sees whether a reply would reach the person.
      provider && !canReply ? windowNote : null,
    ),
    canReply
      ? h(
          "div",
          { class: "row" },
          human ? null : h("button", { class: "btn primary", type: "button", text: tx("Take over"), onclick: (e) => busy(e.currentTarget, () => act(takeOver, "active")) }),
          human ? h("button", { class: "btn", type: "button", text: tx("Hand back to assistant"), onclick: (e) => busy(e.currentTarget, () => act(() => api("POST", `/conversations/${id}/release`, { resolve: false }), "waiting")) }) : null,
          state?.handoffResolvedAt && !human ? null : h("button", { class: "btn", type: "button", text: tx("Resolve"), onclick: (e) => busy(e.currentTarget, () => act(() => api("POST", `/conversations/${id}/release`, { resolve: true }), "resolved")) }),
        )
      : null,
  ));
  const input = h("textarea", { placeholder: !human ? tx("Replying takes the conversation over from the assistant…") : provider ? tx("Reply to the person on {0}…", channelName(provider)) : tx("Reply to the visitor…"), rows: 3, "aria-label": tx("Reply") });
  const draftNote = h("div", { class: "small muted", "aria-live": "polite" });
  // Bumped on every edit and send, so a draft that arrives after the person changed the reply is dropped.
  let revision = 0;
  input.addEventListener("input", () => revision++);
  // Parts in square brackets of the last draft ("[check: …]", "[email]"): asked about if still there when sending.
  let toFill = [];
  // The AI writes a reply into the box; the person reads, edits and sends it. Nothing is sent here.
  const draftButton = h("button", {
    class: "btn",
    type: "button",
    text: tx("Draft with AI"),
    onclick: async () => {
      if (input.value.trim() && !(await confirmAction(tx("Replace what you have written with a draft?"), tx("Replace"), { danger: false }))) return;
      draftButton.disabled = true;
      draftNote.replaceChildren(tx("Writing a draft from the conversation and your knowledge…"));
      const at = revision;
      try {
        const draft = (followUp) => api("POST", `/conversations/${id}/draft${followUp ? "?followUp=true" : ""}`);
        let r;
        try {
          r = await draft(false);
        } catch (err) {
          // The team wrote last: a follow-up (say, after "let me check") only if the person wants one.
          if (err.code !== "conflict" || err.details?.reason !== "no_new_visitor_message") throw err;
          if (!(await confirmAction(tx("The visitor has not written since the team's last reply. Draft a follow-up message anyway?"), tx("Draft a follow-up"), { danger: false }))) {
            return draftNote.replaceChildren();
          }
          r = await draft(true);
        }
        if (!input.isConnected) return;
        if (revision !== at) return draftNote.replaceChildren(tx("The draft was not used: the reply changed while it was being written."));
        toFill = r.toFill ?? [];
        input.value = r.draft;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.rows = Math.min(14, Math.max(3, r.draft.split("\n").length + 1));
        input.focus();
        draftNote.replaceChildren(
          tx("Draft: check it and fill in the parts in square brackets, such as [check: …], before sending."),
          ...(r.sources.length
            ? [" ", tx("From:"), " ", ...r.sources.flatMap((x, i) => [i ? ", " : "", x.url ? h("a", { href: x.url, target: "_blank", rel: "noopener", text: x.title }) : x.title])]
            : [" ", tx("No matching knowledge was found.")]),
        );
      } catch (err) {
        draftNote.replaceChildren(notice((err.code === "conflict" && DRAFT_PROBLEMS()[err.details?.reason]) || errorText(err), true));
      } finally {
        draftButton.disabled = false;
      }
    },
  });
  const form = canReply
    ? h(
        "form",
        {
          onsubmit: (e) => busySubmit(e, async () => {
            const content = input.value.trim();
            if (!content) return;
            // Draft parts not filled in yet: say so and select the first one, unless the person sends anyway.
            const left = toFill.filter((s) => content.includes(s));
            const unfilled = (n) =>
              plural(n, tx("{0} part of the draft in square brackets is still to fill in: {1}. Send anyway?", fmtNumber(n), left[0]),
                tx("{0} parts of the draft in square brackets are still to fill in, such as {1}. Send anyway?", fmtNumber(n), left[0]));
            if (left.length && !(await confirmAction(unfilled(left.length), tx("Send anyway"), { danger: false }))) {
              const at = input.value.indexOf(left[0]);
              input.focus();
              if (at >= 0) input.setSelectionRange(at, at + left[0].length);
              return;
            }
            // Emptied while sending, so a refresh meanwhile cannot carry the sent text into a new composer.
            input.value = "";
            // Also counts as an edit (a draft still being written is dropped) and clears the unsaved mark.
            input.dispatchEvent(new Event("input", { bubbles: true }));
            draftNote.replaceChildren();
            const routeAtSend = pane.closest(".page")?.dataset.route;
            try {
              try {
                await api("POST", `/conversations/${id}/reply`, named({ content }));
              } catch (err) {
                // Someone else is handling it: take it over if the person agrees, then send.
                if (err.status !== 409) throw err;
                if (!(await takeFromOther(err))) throw Object.assign(new Error(""), { declined: true });
                await api("POST", `/conversations/${id}/reply`, named({ content }));
                checkWaitingNow();
                refresh("active");
                return route();
              }
              if (!human) {
                checkWaitingNow();
                refresh("active");
                return route();
              }
              await draw();
            } catch (err) {
              // Give the text back to this conversation's composer, or the one that replaced it during a
              // refresh of the same route; if that conversation is no longer open, show it in the message.
              const composer = input.isConnected
                ? input
                : routeAtSend && document.querySelector(`main > .page[data-route="${CSS.escape(routeAtSend)}"] .inbox-pane textarea`);
              if (composer) {
                composer.value = composer.value ? `${content}\n${composer.value}` : content;
                // Counts as an edit, so a draft still being written does not replace the restored text.
                composer.dispatchEvent(new Event("input", { bubbles: true }));
              }
              // Not sent because the person chose not to take it over: the text is back, nothing to explain.
              if (err.declined && composer) return;
              showError(err.declined ? `${tx("Not sent:")}\n${content}` : composer ? errorText(err) : `${errorText(err)}\n\n${tx("Not sent:")}\n${content}`);
            }
          }),
        },
        field(tx("Your name for visitors"), nameInput, tx("Visitors see this name when you answer. Empty: your account name, or the assistant's team name.")),
        // Before writing: whether the channel still takes a reply.
        provider ? windowNote : null,
        input,
        draftNote,
        h(
          "div",
          { class: "row" },
          h("button", { class: "btn primary", type: "submit", text: tx("Send") }),
          draftButton,
          sendHint,
        ),
      )
    : null;
  if (form) {
    // Leaving with text in the reply box (another request, the menu, Back) asks first; the name field alone does not count.
    const saved = guardUnsaved(form);
    const sync = () => (input.value.trim() ? (form.dataset.dirty = "1") : saved());
    form.addEventListener("input", sync);
    form.addEventListener("change", sync);
  }
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) form?.requestSubmit();
  });
  // What the two ways of ending differ in, for the person handling it.
  const endHint = canReply && human
    ? h("p", { class: "small muted", style: "margin:0 0 8px", text: tx("Hand back to assistant: the assistant answers the visitor again and the request goes back to Waiting, for a colleague to pick up. Resolve: the request is closed.") })
    : null;
  sendHint.textContent = hintText();
  pane.append(...present(header, endHint, thread, form));
  await draw();
  // Live updates of the open conversation.
  const timer = setInterval(() => (pane.isConnected ? draw().catch(() => {}) : clearInterval(timer)), 2500);
}

