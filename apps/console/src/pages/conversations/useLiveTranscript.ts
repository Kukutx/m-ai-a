/**
 * An open conversation keeps up by itself (live/keep.ts): its messages, the colleagues' notes, the details of its answers
 * and how its request stands. What is new comes in under the rest: the line being read stays where it is on the screen; only somebody at
 * the end of a long conversation is taken along to the new message.
 */
import * as React from "react";
import { notifyManager, useQueryClient } from "@tanstack/react-query";
import type { AdminConversation, AdminMessageList, ConversationNote, RunTrace } from "@m-ai-a/protocol";
import { holdLine } from "../../live/hand";
import { inboxLive } from "../../live/inbox";
import { useKept, type Standing } from "../../live/keep";
import { useSupport } from "../../links";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";

/** While somebody writes, or an answer is on its way, which the stream does not tell; in quiet times. */
const EVERY = [5_000, 30_000] as const;
/** A conversation is under way this long after its last message. */
const WARM_MS = 2 * 60_000;
/** This near its end, it is read at its end (px). */
const END_PX = 40;

/** Whether more is to be expected soon: an answer on its way, or a message of a moment ago. */
export function underWay(list: AdminMessageList, now = Date.now()): boolean {
  const last = list.items.at(-1);
  return !!last && (last.status === "streaming" || now - Date.parse(last.createdAt) < WARM_MS);
}

/** The newest messages read again, after the older ones already shown that no longer fit in what is read at once. */
export function withOlder(was: AdminMessageList | undefined, now: AdminMessageList): AdminMessageList {
  const first = now.items[0];
  if (!was || !now.nextCursor || !first) return now;
  const at = was.items.findIndex((m) => m.id === first.id);
  if (at <= 0) return now;
  const kept = new Set(now.corrections?.map((x) => x.messageId));
  const corrections = [...(was.corrections ?? []).filter((x) => !kept.has(x.messageId)), ...(now.corrections ?? [])];
  return { ...now, items: [...was.items.slice(0, at), ...now.items], ...(corrections.length ? { corrections } : {}) };
}

/** What a message says and how it ended: another one, and the details of the answers are read again. */
const told = (list: AdminMessageList | undefined) => JSON.stringify(list?.items.map((m) => [m.id, m.status, m.runId]));

/**
 * A window in the middle of the screen grows at both ends: from the first message that comes in, it grows at its foot
 * alone, and what is in it stays where it is.
 */
function pinTop(box: HTMLElement): void {
  if (box.style.top || parseFloat(getComputedStyle(box).top) === 0 || box.offsetHeight >= window.innerHeight) return;
  // Whole pixels, as the middle is drawn: half a pixel would show as one.
  const top = Math.floor((window.innerHeight - box.offsetHeight) / 2);
  box.style.top = `${top}px`;
  box.style.translate = "-50% 0";
  box.style.maxHeight = `calc(100dvh - ${top}px - 1rem)`;
}
function unpin(box: HTMLElement): void {
  for (const name of ["top", "translate", "max-height"]) box.style.removeProperty(name);
}

export function useLiveTranscript({
  id,
  on,
  askedAt,
  data,
  changed,
  gone,
}: {
  id: string;
  on: Standing;
  askedAt: number;
  data: AdminMessageList | undefined;
  changed: (c: AdminConversation) => void;
  /** It is not there for this person any more. */
  gone: () => void;
}): React.RefObject<HTMLOListElement | null> {
  const client = useQueryClient();
  const key = useQueryKey();
  /** The server gives the provider's support no notes. */
  const support = useSupport();
  const list = React.useRef<HTMLOListElement>(null);
  /** Puts the line being read back in its place, once what was read is drawn. */
  const line = React.useRef<(() => void) | null>(null);
  const [drawn, draw] = React.useReducer((n: number) => n + 1, 0);
  React.useLayoutEffect(() => {
    line.current?.();
    line.current = null;
  }, [data, drawn]);

  // Another size of the screen: in its middle again.
  React.useEffect(() => {
    const again = () => {
      const box = list.current?.closest<HTMLElement>('[data-slot="dialog-content"]');
      if (box) unpin(box);
    };
    window.addEventListener("resize", again);
    return () => window.removeEventListener("resize", again);
  }, []);

  /** Before what was read is drawn: where the person is. */
  const hold = (more: boolean) => {
    const ol = list.current;
    const box = ol?.closest<HTMLElement>('[data-slot="dialog-content"]');
    if (!ol || !box) return;
    pinTop(box);
    const header = box.querySelector<HTMLElement>('[data-slot="dialog-header"]');
    const covered = header && getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0;
    const atEnd = more && box.scrollTop > 0 && box.scrollHeight - box.scrollTop - box.clientHeight < END_PX && !ol.contains(document.activeElement);
    const before = ol.lastElementChild;
    const tall = header?.offsetHeight ?? 0;
    const back = holdLine(box, ol.querySelectorAll<HTMLElement>(":scope > li"), covered);
    line.current = () => {
      back();
      // Its request's state takes a line above the messages: the window grows by it at its top.
      const more = (header?.offsetHeight ?? 0) - tall;
      const top = parseFloat(box.style.top);
      if (more && box.scrollTop <= 0 && top - more >= 16) {
        box.style.top = `${top - more}px`;
        box.style.maxHeight = `calc(100dvh - ${top - more}px - 1rem)`;
      }
      if (!atEnd) return;
      requestAnimationFrame(() => {
        // To the end, but no further than the first new message's own start.
        const first = before?.nextElementSibling;
        if (!first) return;
        const start = first.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - covered - 16;
        box.scrollTop = Math.min(start, box.scrollHeight - box.clientHeight);
      });
    };
  };

  useKept(
    on,
    id,
    {
      read: async (why, signal, still) => {
        const path = `/v1/admin/conversations/${encodeURIComponent(id)}`;
        const was = client.getQueryData<AdminMessageList>(key("conversation", id, "messages"));
        const whole = why.all || why.request || !inboxLive();
        const beside = client.getQueryData<ConversationNote[]>(key("conversation", id, "notes"));
        const [answer, conversation, notes] = await Promise.all([
          api<AdminMessageList>(`${path}/messages?limit=200`, { signal }),
          whole ? api<AdminConversation>(path, { signal }) : null,
          // The stream does not tell a note. Those that were there stay when they cannot be read.
          support ? null : api<ConversationNote[]>(`${path}/notes`, { signal }).catch(() => null),
        ]);
        const now = withOlder(was, answer);
        // A question that ends without an answer says so in its details alone.
        const open = now.items.at(-1)?.role === "user" && underWay(now);
        // Without the details the messages still show; those that were there stay.
        const runs = told(was) !== told(now) || open || why.all ? await api<{ items: RunTrace[] }>(`${path}/runs`, { signal }).catch(() => null) : null;
        await still();
        hold(now.items.length > (was?.items.length ?? 0) || (notes?.length ?? 0) > (beside?.length ?? 0));
        // Told to the page together, so that it draws once.
        notifyManager.batch(() => {
          if (runs) client.setQueryData(key("conversation", id, "runs"), runs);
          if (notes) client.setQueryData(key("conversation", id, "notes"), notes);
          client.setQueryData(key("conversation", id, "messages"), now);
        });
        // After the queries have told the page (in a task of their own): drawn in one go. Also when nothing changed, for what
        // was held is let go then.
        setTimeout(() => {
          if (signal.aborted) return;
          if (conversation) changed(conversation);
          draw();
        });
        return underWay(now);
      },
      concerns: (event) => event.conversationId === id,
      gone,
      every: EVERY,
      moving: data !== undefined && underWay(data),
      gap: [1_000, 1_000],
    },
    askedAt,
  );
  return list;
}
