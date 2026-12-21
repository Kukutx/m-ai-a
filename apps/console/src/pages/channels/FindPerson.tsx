/**
 * Find a person by their number or chat id (views/channels.js findPerson): for a question about their data, or to
 * erase it. Only for those who may reply to visitors (they see addresses); erasing needs conversations:delete.
 */
import * as React from "react";
import type { ChannelThread } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Search } from "lucide-react";
import { api } from "../../session/api";
import { useSession } from "../../session/session";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { Section } from "../../shell/Section";
import { dateTime } from "../../words";
import { TextField } from "../../shell/formFields";
import { addressText, providerName } from "./channelWords";
import { NOT_SIGN_IN } from "./parts";

const FORM = "find-person";

export function FindPerson() {
  const { t, lang } = useI18n();
  const { can } = useSession();
  const [address, setAddress] = React.useState("");
  const [found, setFound] = React.useState<{ address: string; items: ChannelThread[] } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const [erase, setErase] = React.useState<ChannelThread | null>(null);
  const results = React.useRef<HTMLDivElement>(null);
  const opener = React.useRef<HTMLElement | null>(null);

  const search = async (words = address.trim()) => {
    setBusy(true);
    setFailed(null);
    try {
      const r = await api<{ items: ChannelThread[] }>(`/v1/admin/channels/threads?address=${encodeURIComponent(words)}`);
      setFound({ address: words, items: r.items });
    } catch (err) {
      setFailed(err);
    } finally {
      setBusy(false);
    }
  };

  const short = address.trim().length < 3;
  return (
    <Section title={t("Find a person")} description={t("By their number or chat id: for a question about their data, or to erase it.")}>
      <form
        className="flex flex-wrap items-end gap-3"
        role="search"
        aria-label={t("Find a person")}
        onSubmit={(e) => {
          e.preventDefault();
          if (!short && !busy) void search();
        }}
      >
        <TextField
          form={FORM}
          path="address"
          className="min-w-48 grow basis-64 sm:max-w-sm"
          label={t("Number or chat id")}
          hint={t("At least 3 characters: the whole number, or its last digits.")}
          type="search"
          dir="ltr"
          {...NOT_SIGN_IN}
          required
          minLength={3}
          maxLength={64}
          value={address}
          onChange={setAddress}
        />
        <Button type="submit" variant="outline" disabled={busy || short}>
          {busy ? <Spinner aria-hidden="true" /> : <Search aria-hidden="true" />}
          {t("Find")}
        </Button>
      </form>
      <div ref={results} aria-live="polite" className="flex flex-col gap-3 empty:hidden">
        {failed ? <ErrorNotice error={failed} /> : null}
        {found && !failed ? (
          found.items.length ? (
            <ul className="flex flex-col divide-y rounded-lg border" aria-label={t("People found")}>
              {found.items.map((p) => (
                <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                  <div className="flex min-w-0 grow basis-64 flex-col gap-1">
                    <p className="break-words font-medium text-heading">
                      {[providerName(t, p.provider), addressText(p.provider, p.address), p.displayName].filter(Boolean).join(" · ")}
                    </p>
                    <p className="font-mono text-xs break-all text-muted-foreground">{p.subjectId}</p>
                    <p className="text-sm text-muted-foreground">{p.lastInAt ? t("Last message: {0}", dateTime(lang, p.lastInAt)) : t("No message yet.")}</p>
                    {p.optedOutAt ? (
                      <Badge variant="neutral" className="mt-1">
                        {t("asked for no more messages")}
                      </Badge>
                    ) : null}
                  </div>
                  {can("conversations:delete") ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      wrap
                      onClick={(e) => {
                        opener.current = e.currentTarget;
                        setErase(p);
                      }}
                    >
                      {t("Erase this person's data")}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("Nobody found.")}</p>
          )
        ) : null}
      </div>
      {erase ? (
        <EraseDialog
          person={erase}
          onClose={() => setErase(null)}
          onErased={async () => {
            setErase(null);
            await search(found?.address ?? address.trim());
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            const el = opener.current;
            // The row erased took its button with it: the results take the focus.
            if (el?.isConnected) el.focus();
            else results.current?.querySelector<HTMLElement>("li button, p")?.focus();
          }}
        />
      ) : null}
    </Section>
  );
}

function EraseDialog({ person, onClose, onErased, onCloseAutoFocus }: { person: ChannelThread; onClose: () => void; onErased: () => Promise<void>; onCloseAutoFocus: (e: Event) => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const run = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await api(`/v1/admin/subjects/${encodeURIComponent(person.subjectId)}`, { method: "DELETE" });
      await onErased();
    } catch (err) {
      setFailed(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => o || busy || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{t("Erase this person's data")}</DialogTitle>
          <DialogDescription>{t("Erase every conversation of this person and their number? This cannot be undone.")}</DialogDescription>
        </DialogHeader>
        <p className="text-sm break-words">{[providerName(t, person.provider), addressText(person.provider, person.address), person.displayName].filter(Boolean).join(" · ")}</p>
        {failed ? <ErrorNotice error={failed} /> : null}
        <DialogFooter>
          <Button type="button" variant="outline" autoFocus disabled={busy} onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => void run()}>
            {busy ? <Spinner aria-hidden="true" /> : null}
            {t("Erase")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
