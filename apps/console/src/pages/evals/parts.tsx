/** Small pieces the Quality tests page uses in several places: a state label, a progress bar, a question to confirm. */
import * as React from "react";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ErrorNotice } from "../../shell/ErrorNotice";
import type { Tone } from "./evalWords";

/** A state in words, on its tone's surface, the dot before it. */
export function StateBadge({ tone, children, busy = false }: { tone: Tone; children: React.ReactNode; busy?: boolean }) {
  return (
    <Badge variant={tone}>
      {busy ? <Spinner aria-hidden="true" /> : <BadgeDot />}
      {children}
    </Badge>
  );
}

/** How far a run has come: a bar named by its label, the share in words for screen readers. */
export function Progress({ value, label }: { value: number; label: string }) {
  const style = { "--done": `${value}%` } as React.CSSProperties;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} className="h-2 w-full overflow-hidden rounded-full bg-muted">
      <div className="h-full w-(--done) rounded-full bg-primary transition-[width]" style={style} />
    </div>
  );
}

/**
 * Asks once before something is lost: the question is the title, the consequence one line, «Annulla» first and
 * focused. The dialog stays, with the reason, when the server refuses.
 */
export function ConfirmDialog({
  title,
  consequence,
  action,
  run,
  onClose,
  onCloseAutoFocus,
}: {
  title: string;
  consequence: string;
  action: string;
  run: () => Promise<unknown>;
  onClose: () => void;
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const go = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await run();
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
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{consequence}</DialogDescription>
        </DialogHeader>
        <div aria-live="polite" className="empty:hidden">
          {failed ? <ErrorNotice error={failed} /> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy} autoFocus>
            {t("Cancel")}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void go()}>
            {busy ? <Spinner aria-hidden="true" /> : null}
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A line read out to screen readers once an action is done ("Question added."), and shown where it happened until
 * the next one. `say` replaces the line; the same words twice are read twice.
 */
export function useAnnouncer(): { say: (text: string) => void; line: React.ReactNode } {
  const [said, setSaid] = React.useState<{ text: string; n: number }>({ text: "", n: 0 });
  const say = React.useCallback((text: string) => setSaid((s) => ({ text, n: s.n + 1 })), []);
  const line = (
    // Always in the page (a live region added with its text is not read everywhere); empty, it takes no room.
    <p role="status" className="text-sm text-muted-foreground">
      {said.text ? <span key={said.n}>{said.text}</span> : null}
    </p>
  );
  return { say, line };
}

/** The control a dialog was opened from gets the focus back when it closes; if it is gone, the page's title. */
export function useReturnFocus(): { from: (el?: HTMLElement | null) => void; back: (e: Event) => void } {
  const opener = React.useRef<HTMLElement | null>(null);
  return {
    from: (el) => {
      opener.current = el ?? (document.activeElement as HTMLElement | null);
    },
    back: (e) => {
      e.preventDefault();
      const el = opener.current;
      if (el?.isConnected) el.focus();
      else document.querySelector<HTMLElement>("main h1")?.focus();
    },
  };
}
