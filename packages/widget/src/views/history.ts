/** The list of conversations (History, or the Messages tab), and what the assistant remembers about a signed-in user. */
import type { ChatController } from "../chat/controller.js";
import { downloadTranscript, storedMessages } from "../chat/transcript.js";
import { I, h, loading } from "../dom.js";
import { errorText } from "../format.js";
import { tabsOn, type Screen } from "../state.js";

/** The visitor's conversations: open one, or delete it. `focus`: the first button of the list takes it. */
export async function showHistory(s: Screen, chat: ChatController, focus = true) {
  const { env, nav, client } = s;
  nav.view = "history";
  // A list asked for earlier and answered after a newer one (the language changed, History opened again) is dropped,
  // its error too: it may hold a conversation deleted meanwhile.
  const moves = nav.moves;
  if (tabsOn(env)) nav.tab = "messages";
  s.chrome();
  const list = h("div", { class: "ga-history" });
  if (tabsOn(env)) {
    const start = h("button", { class: "ga-btn ga-btn-primary ga-history-new", type: "button", text: env.t.askQuestion });
    start.addEventListener("click", () => s.newChat());
    list.appendChild(start);
  }
  s.body.replaceChildren(loading());
  try {
    // With the close question on, also those this tab reaches under another id (the one kept on this device, the one
    // left for it here), each read under its own id (Client.held).
    const [page, held] = await Promise.all([client.listConversations(), client.heldConversations()]);
    if (nav.moves !== moves) return;
    const t = env.t;
    // A tab that took up a conversation kept on this device lists only the visitor's kept ones and its own (see Client.listed).
    const own = page.items.filter((c) => client.listed(c.id));
    const items = [...own, ...held.filter((c) => !own.some((o) => o.id === c.id))].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    if (!items.length) list.appendChild(h("div", { class: "ga-empty", text: t.noConversations }));
    for (const conv of items) {
      const open = h(
        "button",
        { class: "ga-history-open", type: "button" },
        h("span", { text: conv.title || t.untitled }),
        h("small", { text: new Date(conv.updatedAt).toLocaleString(env.lang, { dateStyle: "medium", timeStyle: "short" }) }),
      );
      // Checked again when pressed: gone from this device meanwhile (another tab), it opens nothing. One under another id
      // becomes the tab's (not while an answer is written in the one on screen).
      open.addEventListener("click", () => {
        if (client.isHeld(conv.id)) {
          if (!chat.answering && client.takeUp(conv.id)) void chat.load(conv.id);
          else if (!chat.answering) row.remove();
        } else if (client.listed(conv.id)) void chat.load(conv.id);
        else row.remove();
      });
      // Apart from the download beside it (a gap), and asked first: this one deletes on the server, for good.
      const del = h("button", { class: "ga-icon-btn ga-history-del", type: "button", html: I.trash, "aria-label": t.deleteConversation, title: t.deleteConversation });
      const row = h("div", { class: "ga-history-item" }, open, del);
      const remove = async () => {
        // Once (a press while it deletes does nothing); the focus on its button meanwhile (the notice that asked is gone).
        if (del.getAttribute("aria-busy")) return;
        del.setAttribute("aria-busy", "true");
        del.focus();
        try {
          await client.deleteConversation(conv.id);
          client.gone(conv.id);
          // The focus to the conversation after it (else before it), else the list's first button; only from this row.
          const near = (row.nextElementSibling ?? row.previousElementSibling)?.querySelector<HTMLButtonElement>(".ga-history-open");
          const had = row.contains((row.getRootNode() as Document | ShadowRoot).activeElement);
          row.remove();
          if (chat.conversationId === conv.id) chat.reset(false);
          if (had && nav.view === "history") (near ?? list.querySelector<HTMLButtonElement>("button"))?.focus();
        } catch (err) {
          s.banner(errorText(env.t, err));
        } finally {
          del.removeAttribute("aria-busy");
        }
      };
      del.addEventListener("click", () => {
        if (!del.getAttribute("aria-busy")) s.ask(t.deleteConfirm, t.deleteConversation, () => void remove(), () => del.focus());
      });
      // Saved as a text file (1.0.55), read from the server as the chat would show it; nothing new is stored.
      const save = h("button", { class: "ga-icon-btn", type: "button", html: I.download, "aria-label": t.download, title: t.download });
      save.addEventListener("click", () => {
        if (save.getAttribute("aria-busy")) return;
        save.setAttribute("aria-busy", "true");
        storedMessages(client, conv.id)
          .then((messages) => {
            downloadTranscript(env, messages, s.body);
            s.announce(t.downloaded);
          })
          .catch((err: unknown) => s.banner(errorText(env.t, err)))
          .finally(() => save.removeAttribute("aria-busy"));
      });
      del.before(save);
      list.appendChild(row);
    }
    s.body.replaceChildren(list);
    if (client.subjectKind === "user") void memories(s, list);
    if (focus) list.querySelector<HTMLButtonElement>("button")?.focus();
  } catch (err) {
    if (nav.moves !== moves) return;
    s.body.replaceChildren();
    s.banner(errorText(env.t, err));
  }
}

/** "What I remember": the signed-in user's memories, each erasable. */
async function memories(s: Screen, after: HTMLElement) {
  const { env, client } = s;
  const t = env.t;
  try {
    const page = await client.listMemories();
    if (s.nav.view !== "history") return;
    // Shown while memory is on, and whenever something is stored (so it can always be erased).
    if (!env.cfg?.memory && !page.items.length) return;
    const list = h("ul", { class: "ga-memory-list" });
    const empty = h("div", { class: "ga-empty", text: t.memoryEmpty });
    const all = h("button", { class: "ga-link-btn", type: "button", text: t.forgetAll });
    const sync = () => {
      empty.hidden = list.childElementCount > 0;
      all.hidden = list.childElementCount === 0;
    };
    for (const m of page.items) {
      const del = h("button", { class: "ga-icon-btn", type: "button", html: I.trash, "aria-label": `${t.forget}: ${m.content}`, title: t.forget });
      const row = h("li", { class: "ga-memory-item" }, h("span", { text: m.content }), del);
      del.addEventListener("click", async () => {
        try {
          await client.deleteMemory(m.id);
          row.remove();
          sync();
        } catch (err) {
          s.banner(errorText(env.t, err));
        }
      });
      list.appendChild(row);
    }
    all.addEventListener("click", async () => {
      try {
        await client.deleteAllMemories();
        list.replaceChildren();
        sync();
      } catch (err) {
        s.banner(errorText(env.t, err));
      }
    });
    sync();
    after.after(h("section", { class: "ga-memory", "aria-label": t.memoryTitle }, h("h3", { text: t.memoryTitle }), h("p", { class: "ga-memory-hint", text: t.memoryHint }), list, empty, all));
  } catch {
    // Memory is optional; the conversation list stays usable.
  }
}
