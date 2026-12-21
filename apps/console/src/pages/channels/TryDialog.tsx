/**
 * Try a simulator channel (views/channels.js tryIt): write as a person would, from a number of your choice, and read
 * what the assistant sent back as the person would see it, with its options as buttons. No outside account. The
 * answers are read for a while after each message, so the next one can be written meanwhile.
 */
import * as React from "react";
import type { ChannelConnection, ConversationChannel } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { RefreshCw, Send } from "lucide-react";
import { api } from "../../session/api";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { TextField } from "../../shell/formFields";
import { OUT_STATES } from "./channelWords";
import { NOT_SIGN_IN } from "./parts";
import { rendered } from "./rendered";

const FORM = "try";

interface Bubble {
  key: string;
  at: number;
  out: boolean;
  text: string;
  choices?: { id: string; label: string }[];
  state?: string;
}

/** How often and how long the answers are read after a message (the classic page's 750 ms, 24 times). */
const POLL_MS = 750;
const POLLS = 24;

export function TryDialog({ widgetId, name, connection, onClose, onCloseAutoFocus }: { widgetId: string; name: string; connection: ChannelConnection; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t } = useI18n();
  const markup = String(connection.settings.markup ?? "stars");
  const [from, setFrom] = React.useState("+390000000001");
  const [text, setText] = React.useState("");
  const [mine, setMine] = React.useState<{ at: number; text: string }[]>([]);
  const [sent, setSent] = React.useState<ConversationChannel["items"]>([]);
  const [failed, setFailed] = React.useState<unknown>(null);
  const [busy, setBusy] = React.useState(false);
  const polling = React.useRef(0);
  const alive = React.useRef(true);
  const log = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => () => void (alive.current = false), []);

  /** What the assistant sent to this number on this channel, oldest first. */
  const refresh = React.useCallback(async () => {
    const found = await api<{ items: { widgetId: string; conversationId: string | null }[] }>(`/v1/admin/channels/threads?address=${encodeURIComponent(from.trim())}`).catch(() => ({ items: [] }));
    const thread = found.items.find((x) => x.widgetId === widgetId);
    const items = thread?.conversationId ? (await api<ConversationChannel>(`/v1/admin/conversations/${encodeURIComponent(thread.conversationId)}/channel?limit=200`)).items : [];
    if (alive.current) setSent(items);
  }, [from, widgetId]);

  // What this number already has, on opening.
  React.useEffect(() => void refresh().catch(setFailed), []);

  const poll = async () => {
    const run = ++polling.current;
    for (let i = 0; i < POLLS && run === polling.current && alive.current; i++) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      if (run === polling.current && alive.current) await refresh().catch(() => undefined);
    }
  };

  const send = async (body: { kind?: "choice"; text: string; label?: string }) => {
    setFailed(null);
    setMine((m) => [...m, { at: Date.now(), text: body.label ?? body.text }]);
    try {
      await api(`/v1/admin/widgets/${encodeURIComponent(widgetId)}/channel/simulate`, { method: "POST", body: { from: from.trim(), text: body.text, ...(body.kind ? { kind: body.kind } : {}) } });
      await refresh();
      void poll();
    } catch (err) {
      setFailed(err);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const words = text.trim();
    if (!words || busy) return;
    setBusy(true);
    setText("");
    try {
      await send({ text: words });
    } finally {
      setBusy(false);
    }
  };

  const stateText = (state: string) => {
    const words = OUT_STATES[state];
    return words ? t(words) : state;
  };
  const bubbles: Bubble[] = [
    ...mine.map((m, i) => ({ key: `in-${i}`, at: m.at, out: false, text: m.text })),
    ...sent.map((o) => ({ key: o.id, at: Date.parse(o.createdAt), out: true, text: o.text, choices: o.choices ?? [], state: o.state })),
  ].sort((a, b) => a.at - b.at);
  const last = bubbles.findLast((b) => b.out);

  // The newest message in view.
  React.useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [bubbles.length, sent]);

  return (
    <Dialog open onOpenChange={(o) => o || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Try {0}", name)}</DialogTitle>
          <DialogDescription>{t("The simulator needs no outside account: what you write here arrives as from a phone, and the assistant's texts show as the person would read them.")}</DialogDescription>
        </DialogHeader>
        <form id="try-form" className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
          <TextField form={FORM} path="from" className="max-w-xs" label={t("Sender's number")} {...NOT_SIGN_IN} dir="ltr" required maxLength={64} value={from} onChange={setFrom} />
          <div ref={log} role="log" aria-label={t("Messages")} aria-live="polite" className="flex max-h-96 min-h-40 flex-col gap-2 overflow-y-auto rounded-lg border bg-muted p-3">
            {bubbles.length ? (
              bubbles.map((b) => (
                <div key={b.key} className={b.out ? "flex flex-col items-start gap-1" : "flex flex-col items-end gap-1"}>
                  <div dir="auto" className={b.out ? "max-w-[85%] rounded-lg border bg-card p-2.5 text-sm break-words whitespace-pre-wrap" : "max-w-[85%] rounded-lg bg-primary p-2.5 text-sm break-words whitespace-pre-wrap text-primary-foreground"}>
                    <span className="sr-only">{b.out ? `${t("Assistant")}: ` : `${t("You")}: `}</span>
                    {b.out ? rendered(b.text, markup) : b.text}
                  </div>
                  {b.out && b.state && b.state !== "sent" ? <span className="text-xs text-muted-foreground">{stateText(b.state)}</span> : null}
                  {b.out && b === last && b.choices?.length ? (
                    <div className="flex flex-wrap gap-2">
                      {b.choices.map((c) => (
                        <Button key={c.id} type="button" variant="outline" size="sm" wrap onClick={() => void send({ kind: "choice", text: c.id, label: c.label })}>
                          {c.label}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">{t("Nothing sent yet.")}</p>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <TextField
              form={FORM}
              path="text"
              className="min-w-48 grow basis-64"
              label={t("Message")}
              {...NOT_SIGN_IN}
              spellCheck
              required
              maxLength={500}
              placeholder={t("e.g. What are the opening hours?")}
              value={text}
              onChange={setText}
              autoFocus
            />
            <Button type="submit" disabled={busy || !text.trim() || !from.trim()}>
              {busy ? <Spinner aria-hidden="true" /> : <Send aria-hidden="true" />}
              {t("Send")}
            </Button>
            <Button type="button" variant="outline" onClick={() => void refresh().catch(setFailed)}>
              <RefreshCw aria-hidden="true" />
              {t("Refresh")}
            </Button>
          </div>
          {failed ? <ErrorNotice error={failed} /> : null}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
