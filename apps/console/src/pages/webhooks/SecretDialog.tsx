/**
 * A webhook's signing secret, shown once (views/webhooks.js signingSecretBox): after a new webhook and after a
 * rotation. Copy has the focus; closing before a copy asks first, since the secret is not shown again, and so do
 * Back, a menu entry and a reload (the browser's own question), as the classic page's mayLeave and beforeunload.
 */
import * as React from "react";
import { useBlocker } from "@tanstack/react-router";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { useI18n } from "@m-ai-a/ui/i18n";
import { TriangleAlert } from "lucide-react";
import { CopyButton } from "../channels/parts";

export function SecretDialog({ title, secret, onClose, onCloseAutoFocus }: { title: string; secret: string; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t } = useI18n();
  const [copied, setCopied] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const leave = React.useRef<HTMLButtonElement>(null);
  const copyButton = React.useRef<HTMLButtonElement>(null);
  const close = () => (copied ? onClose() : setAsking(true));
  // A move to another page before the copy is refused, and the question shows here.
  const uncopied = React.useRef(true);
  uncopied.current = !copied;
  useBlocker({
    shouldBlockFn: () => {
      if (uncopied.current) setAsking(true);
      return uncopied.current;
    },
    enableBeforeUnload: () => uncopied.current,
  });
  React.useEffect(() => {
    if (asking) leave.current?.focus();
  }, [asking]);
  const label = t("Signing secret (shown once)");
  return (
    <Dialog open onOpenChange={(o) => o || close()}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={(e) => {
          // Copy is the one thing to do here: it has the focus.
          e.preventDefault();
          copyButton.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {t("Your endpoint uses it to check that each delivery really comes from this server (Standard Webhooks signature). Store it with the endpoint's settings, never in browser code.")}
          </DialogDescription>
        </DialogHeader>
        <div role="group" aria-label={label} className="flex flex-col gap-2">
          <p className="text-sm font-medium">{label}</p>
          <code className="rounded-md bg-muted px-2 py-1 font-mono text-sm break-all" dir="ltr">
            {secret}
          </code>
          <div>
            <CopyButton
              value={secret}
              what={label}
              ref={copyButton}
              onCopied={() => {
                setCopied(true);
                setAsking(false);
              }}
            />
          </div>
        </div>
        <div aria-live="assertive" className="empty:hidden">
          {asking ? (
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertDescription>
                <p id="webhook-secret-uncopied">{t("Close without copying the signing secret? It is not shown again.")}</p>
                <Button ref={leave} type="button" variant="outline" size="sm" className="mt-2" aria-describedby="webhook-secret-uncopied" onClick={onClose}>
                  {t("Close without copying")}
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" onClick={close}>
            {t("Done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
