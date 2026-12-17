/**
 * A channel's switch is its widget's pause (views/channels.js switchButton): on, the server first gives the provider
 * its own address where it can (Telegram), then the widget runs; off, it is paused and people who write are told so.
 */
import * as React from "react";
import type { ChannelActionResult, ChannelAdapterInfo } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { api } from "../../session/api";
import { ErrorNotice } from "../../shell/ErrorNotice";

const path = (widgetId: string, rest: string) => `/v1/admin/widgets/${encodeURIComponent(widgetId)}${rest}`;

/**
 * Switches a channel on: registers this server's address at the provider first when the adapter can, then resumes
 * the widget. The provider's refusal is returned (nothing is switched on); null when it is on.
 */
export async function switchOn(widgetId: string, adapter: ChannelAdapterInfo | null | undefined): Promise<ChannelActionResult | null> {
  if (adapter?.capabilities.register) {
    const r = await api<ChannelActionResult>(path(widgetId, "/channel/register"), { method: "POST" });
    if (!r.ok) return r;
  }
  await api(path(widgetId, "/resume"), { method: "POST" });
  return null;
}

/** Asks before switching a channel off, says what people who write will get, then pauses it. */
export function SwitchOffDialog({ widgetId, name, onClose, onDone, onCloseAutoFocus }: { widgetId: string; name: string; onClose: () => void; onDone: () => void | Promise<void>; onCloseAutoFocus?: (e: Event) => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const off = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await api(path(widgetId, "/pause"), { method: "POST", body: { mode: "notice" } });
      await onDone();
      onClose();
    } catch (err) {
      setFailed(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => o || busy || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Switch off \"{0}\"?", name)}</DialogTitle>
          <DialogDescription>{t("People who write are told that the assistant is paused; what they send meanwhile is not answered later. Conversations with a person go on.")}</DialogDescription>
        </DialogHeader>
        {failed ? <ErrorNotice error={failed} /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} autoFocus>
            {t("Cancel")}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void off()}>
            {busy ? <Spinner aria-hidden="true" /> : null}
            {t("Switch off")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
