/** «Continue» after a page that waits for the person: the recovery codes, or how many are left. */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { FormError } from "./parts";
import { useSubmit } from "./useSubmit";

/** Goes on once at a time. When the server cannot be asked, it says why above the button, which has the focus to be pressed again. */
export function GoOn({ disabled = false, onGo }: { disabled?: boolean; onGo: () => Promise<void> | void }) {
  const { t } = useI18n();
  const { busy, error, run } = useSubmit();
  const button = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (error && !busy) button.current?.focus();
  }, [error, busy]);
  return (
    <div className="flex flex-col gap-4 print:hidden">
      <FormError message={error} />
      <Button ref={button} wrap variant="flat" size="xl" className="w-full" disabled={disabled || busy} onClick={() => void run(async () => await onGo())}>
        {busy ? <Spinner /> : null}
        {t("Continue")}
      </Button>
    </div>
  );
}
