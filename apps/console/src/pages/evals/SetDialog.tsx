/**
 * A new test set, or a change to one (views/evals.js suiteForm): its name, a line about it and the assistant it tests.
 * A change sends only what this person changed, so a colleague's change to another field stays. The dialog asks
 * before typed text is dropped, and stays open with the reason when the server refuses.
 */
import * as React from "react";
import type { Assistant, EvalSuite } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { api } from "../../session/api";
import { ErrorNotice, errorWords } from "../../shell/ErrorNotice";
import { useUnsavedGuard } from "../../shell/unsaved";
import { AreaField, focusRefused, labelsIn, refusedOf, SelectField, TextField } from "../../shell/formFields";

const FORM = "test-set";

export function SetDialog({
  suite,
  assistants,
  onSaved,
  onClose,
  onCloseAutoFocus,
}: {
  suite: EvalSuite | null;
  assistants: readonly Assistant[];
  onSaved: (saved: EvalSuite) => void | Promise<void>;
  onClose: () => void;
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const { t, lang } = useI18n();
  const opened = React.useMemo(() => ({ name: suite?.name ?? "", description: suite?.description ?? "", assistantId: suite?.assistantId ?? assistants[0]?.id ?? "" }), [suite, assistants]);
  const [form, setForm] = React.useState(opened);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const [nameMissing, setNameMissing] = React.useState(false);
  const box = React.useRef<HTMLDivElement>(null);
  const dirty = form.name !== opened.name || form.description !== opened.description || form.assistantId !== opened.assistantId;
  const guard = useUnsavedGuard(dirty);
  const words = failed ? errorWords({ t, lang }, failed, labels) : null;
  const refused = new Map(refusedOf(words));
  if (nameMissing && !refused.has("name")) refused.set("name", t("Write a name."));
  // An assistant deleted meanwhile is still named, so the choice shows what the set tests.
  const options = assistants.some((a) => a.id === form.assistantId) || !form.assistantId ? assistants.map((a) => [a.id, a.name] as const) : [[form.assistantId, form.assistantId] as const, ...assistants.map((a) => [a.id, a.name] as const)];

  React.useEffect(() => {
    if (failed) focusRefused(box.current, FORM, refused);
    // Only when a save ends refused.
  }, [failed]);

  const close = () => (busy ? undefined : guard.leave(onClose));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!form.name.trim()) {
      setNameMissing(true);
      document.getElementById(`${FORM}-name`)?.focus();
      return;
    }
    setBusy(true);
    setFailed(null);
    try {
      const saved = suite
        ? await api<EvalSuite>(`/v1/admin/evals/${encodeURIComponent(suite.id)}`, {
            method: "PATCH",
            body: {
              ...(form.name.trim() !== opened.name ? { name: form.name.trim() } : {}),
              ...(form.description.trim() !== opened.description ? { description: form.description.trim() } : {}),
              ...(form.assistantId !== opened.assistantId ? { assistantId: form.assistantId } : {}),
            },
          })
        : await api<EvalSuite>("/v1/admin/evals", { method: "POST", body: { name: form.name.trim(), description: form.description.trim(), assistantId: form.assistantId } });
      guard.allowNextMove();
      await onSaved(saved);
    } catch (err) {
      setLabels(labelsIn(box.current));
      setFailed(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => o || close()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{suite ? t("Edit the test set") : t("New test set")}</DialogTitle>
          <DialogDescription>{t("A test set holds the questions to ask one assistant, with what you expect of each answer.")}</DialogDescription>
        </DialogHeader>
        <div ref={box}>
          <form id={`${FORM}-form`} className="flex flex-col gap-5" onSubmit={(e) => void submit(e)} noValidate>
            <TextField
              form={FORM}
              path="name"
              label={t("Name")}
              required
              maxLength={100}
              autoFocus
              placeholder={t("Frequent questions")}
              value={form.name}
              onChange={(name) => {
                setNameMissing(false);
                setForm((f) => ({ ...f, name }));
              }}
              refused={refused}
            />
            <AreaField form={FORM} path="description" label={t("Description (optional)")} rows={2} maxLength={1000} value={form.description} onChange={(description) => setForm((f) => ({ ...f, description }))} refused={refused} />
            <SelectField
              form={FORM}
              path="assistantId"
              label={t("Assistant")}
              hint={t("The assistant that answers when the tests run. Each run can also try another one.")}
              value={form.assistantId}
              onChange={(assistantId) => setForm((f) => ({ ...f, assistantId }))}
              options={options}
              refused={refused}
            />
          </form>
          <div aria-live="polite" className="mt-4 empty:hidden">
            {failed ? <ErrorNotice error={failed} labels={labels} /> : null}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            {t("Cancel")}
          </Button>
          <Button type="submit" form={`${FORM}-form`} disabled={busy || !form.assistantId}>
            {busy ? <Spinner aria-hidden="true" /> : null}
            {suite ? t("Save") : t("Create")}
          </Button>
        </DialogFooter>
      </DialogContent>
      {guard.prompt}
    </Dialog>
  );
}
