/**
 * A new channel (views/channels.js newChannel): the channel first, whole, with what it is under it; then its name and
 * assistant side by side, and its language. It starts off; the connection's details follow in the channel's own
 * dialog, which opens next at its first field to fill in.
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Assistant, ChannelAdapterInfo, Widget } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { languageName, useInstallation } from "../../languages/installation";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice, errorWords } from "../../shell/ErrorNotice";
import { useUnsavedGuard } from "../../shell/unsaved";
import { FORM_STACK, FormRow } from "../../shell/form";
import { focusRefused, refusedOf, SelectField, TextField } from "../../shell/formFields";
import { adapterName, adapterNote, nameExample } from "./channelWords";
import { NOT_SIGN_IN } from "./parts";

const FORM = "new-channel";

export function NewChannelDialog({
  assistants,
  adapters,
  onClose,
  onCreated,
  onCloseAutoFocus,
}: {
  assistants: Assistant[];
  adapters: ChannelAdapterInfo[];
  onClose: () => void;
  onCreated: (widget: Widget) => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const installation = useInstallation();
  const [name, setName] = React.useState("");
  const [assistantId, setAssistantId] = React.useState(assistants[0]?.id ?? "");
  const [language, setLanguage] = React.useState<string | null>(null);
  const [provider, setProvider] = React.useState(adapters[0]?.id ?? "");
  const [busy, setBusy] = React.useState(false);
  const [refusal, setRefusal] = React.useState<unknown>(null);
  const content = React.useRef<HTMLFormElement>(null);
  const guard = useUnsavedGuard(name.trim() !== "");
  // The installation's language until another is chosen.
  const locale = language ?? installation.data?.language ?? "";
  const languages = installation.data?.languages ?? [];

  const labels = { name: t("Name"), assistantId: t("Assistant"), defaultLocale: t("Language"), provider: t("Channel") };
  const refused = React.useMemo(() => refusedOf(refusal ? errorWords({ t, lang }, refusal, labels) : null), [refusal, t, lang]);
  React.useEffect(() => {
    if (refusal) focusRefused(content.current, FORM, refused);
  }, [refusal]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      const { widget } = await api<{ widget: Widget }>("/v1/admin/widgets", { method: "POST", body: { kind: "channel", name: name.trim(), assistantId, defaultLocale: locale } });
      await api(`/v1/admin/widgets/${encodeURIComponent(widget.id)}/channel`, { method: "PUT", body: { provider } });
      void queryClient.invalidateQueries({ queryKey: key("channels") });
      void queryClient.invalidateQueries({ queryKey: key("readiness") });
      guard.allowNextMove();
      onCreated(widget);
    } catch (err) {
      setRefusal(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open onOpenChange={(o) => o || busy || guard.leave(onClose)}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
          <DialogHeader>
            <DialogTitle>{t("New channel")}</DialogTitle>
            <DialogDescription>{t("The channel starts off: switch it on once it is set up.")}</DialogDescription>
          </DialogHeader>
          <form id={FORM} ref={content} className={FORM_STACK} onSubmit={(e) => void submit(e)}>
            <SelectField
              form={FORM}
              path="provider"
              label={t("Channel")}
              hint={adapterNote(t, adapters.find((a) => a.id === provider))}
              value={provider}
              onChange={setProvider}
              options={adapters.map((a) => [a.id, adapterName(t, a)] as const)}
              refused={refused}
            />
            <FormRow whole={assistants.map((a) => a.name)}>
              <TextField form={FORM} path="name" label={t("Name")} {...NOT_SIGN_IN} spellCheck required maxLength={100} placeholder={nameExample(t, provider)} value={name} onChange={setName} refused={refused} autoFocus />
              <SelectField form={FORM} path="assistantId" label={t("Assistant")} value={assistantId} onChange={setAssistantId} options={assistants.map((a) => [a.id, a.name] as const)} refused={refused} />
            </FormRow>
            <SelectField
              form={FORM}
              path="defaultLocale"
              narrow
              label={t("Language")}
              hint={t("The language of automatic messages.")}
              value={locale}
              onChange={setLanguage}
              options={languages.length ? languages.map((l) => [l.code, l.name] as const) : locale ? [[locale, languageName(locale, installation.data)] as const] : []}
              disabled={installation.isPending}
              refused={refused}
            />
            {refusal ? <ErrorNotice error={refusal} labels={labels} /> : null}
            {installation.isError ? <ErrorNotice error={installation.error} retry={() => void installation.refetch()} /> : null}
          </form>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => guard.leave(onClose)}>
              {t("Cancel")}
            </Button>
            <Button type="submit" form={FORM} disabled={busy || !locale}>
              {busy ? <Spinner aria-hidden="true" /> : null}
              {t("Create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}
