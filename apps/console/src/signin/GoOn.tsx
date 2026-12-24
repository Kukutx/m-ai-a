/** «Continue» after a page that waits for the person: the recovery codes, or how many are left. */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { cn } from "@m-ai-a/ui/lib/utils";
import { FormError } from "./parts";
import { useSubmit } from "./useSubmit";

/**
 * Goes on once at a time. When the server cannot be asked, it says why above the button, which has the focus to be pressed
 * again. `apart`: with room of its own above, on a page that leaves none between its parts.
 */
export function GoOn({ disabled = false, apart = false, onGo }: { disabled?: boolean; apart?: boolean; onGo: () => Promise<void> | void }) {
  const { t } = useI18n();
  const { busy, error, run } = useSubmit();
  const button = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (error && !busy) button.current?.focus();
  }, [error, busy]);
  return (
    <>
      {error ? (
        <div className={cn("print:hidden", apart && "mt-4")}>
          <FormError message={error} />
        </div>
      ) : null}
      <Button ref={button} wrap variant="flat" size="xl" className={cn("w-full print:hidden", apart && (error ? "mt-4" : "mt-2"))} disabled={disabled || busy} onClick={() => void run(async () => await onGo())}>
        {busy ? <Spinner /> : null}
        {t("Continue")}
      </Button>
    </>
  );
}
