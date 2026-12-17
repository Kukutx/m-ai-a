/**
 * Asks before an action that cannot simply be taken back (remove, disable, reset, turn off): what it does in one or two
 * sentences, Cancel first and focused, the action named on its button. A refusal stays in the dialog, where it happened.
 */
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ErrorNotice } from "../../shell/ErrorNotice";

export function ConfirmDialog({
  title,
  text,
  action,
  danger = true,
  run,
  onDone,
  onClose,
  onCloseAutoFocus,
  children,
}: {
  title: string;
  text: React.ReactNode;
  /** The button's words: what happens ("Remove", "Disable"). */
  action: string;
  danger?: boolean;
  run: () => Promise<unknown>;
  /** After the action went through (the dialog closes itself). */
  onDone?: () => void;
  onClose: () => void;
  onCloseAutoFocus?: (e: Event) => void;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  const go = useMutation({
    mutationFn: run,
    onSuccess: () => {
      onDone?.();
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => o || go.isPending || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        {children}
        {go.isError ? <ErrorNotice error={go.error} /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} autoFocus>
            {t("Cancel")}
          </Button>
          <Button variant={danger ? "destructive" : "default"} disabled={go.isPending} onClick={() => go.mutate()}>
            {go.isPending ? <Spinner aria-hidden="true" /> : null}
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
