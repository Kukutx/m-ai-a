/**
 * Erase a visitor's data (right to erasure, DELETE /subjects/{id}). Before anything goes, the page counts what would
 * go (the visitor's conversations, with their dates, and what assistants remember about them) and asks for a typed
 * word: nothing is erased by a slip. The answer says what was erased.
 */
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import type { AdminConversation, MemoryList } from "@m-ai-a/protocol";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Field, FieldDescription, FieldLabel } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { CircleCheck, Info, TriangleAlert } from "lucide-react";
import { PageLink } from "../../links";
import { api } from "../../session/api";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { formats } from "../../format";
import { confirmed, erasePreview, nothingToErase, ownConversations, type ErasePreview } from "./model";

/** Pages of 200 read to count the visitor's conversations: past them the count says "at least". */
const MAX_PAGES = 20;

/** Counts what erasing `subjectId` removes, without removing anything. */
async function preview(subjectId: string): Promise<ErasePreview & { more: boolean }> {
  const found: AdminConversation[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const q = new URLSearchParams({ q: subjectId, limit: "200", ...(cursor ? { cursor } : {}) });
    const page: { items: AdminConversation[]; nextCursor: string | null } = await api(`/v1/admin/conversations?${q}`);
    found.push(...ownConversations(subjectId, page.items));
    cursor = page.nextCursor;
  } while (cursor && ++pages < MAX_PAGES);
  const memories = await api<MemoryList>(`/v1/admin/subjects/${encodeURIComponent(subjectId)}/memories`);
  return { ...erasePreview(subjectId, found, memories.items.length), more: cursor !== null };
}

interface Erased {
  deletedConversations: number;
  deletedMemories: number;
  deletedChannelThreads?: number;
}

export function EraseData() {
  const { t, plural } = useI18n();
  const [subject, setSubject] = React.useState("");
  const [result, setResult] = React.useState<{ who: string; erased: Erased } | null>(null);
  const field = React.useRef<HTMLInputElement>(null);
  const check = useMutation({ mutationFn: preview, onMutate: () => setResult(null) });
  const found = check.data && !nothingToErase(check.data) ? check.data : null;
  const empty = check.data && nothingToErase(check.data) ? check.data : null;

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const who = subject.trim();
          if (who && !check.isPending) check.mutate(who);
        }}
      >
        <Field>
          <FieldLabel htmlFor="settings-erase-subject">{t("Visitor ID")}</FieldLabel>
          <Input
            ref={field}
            id="settings-erase-subject"
            name="subjectId"
            required
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            placeholder={t("user:123 or anon:…")}
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              check.reset();
            }}
            aria-describedby="settings-erase-hint"
          />
          <FieldDescription id="settings-erase-hint">
            {t("As shown in Conversations, in the Visitor column.")}{" "}
            <PageLink pageId="conversations" className="font-medium text-primary underline-offset-4 hover:underline">
              {t("Open Conversations")}
            </PageLink>
          </FieldDescription>
        </Field>
        <div>
          <Button type="submit" variant="outline" disabled={check.isPending}>
            {check.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Erase this visitor's data…")}
          </Button>
        </div>
        {check.isError ? <ErrorNotice error={check.error} /> : null}
        <div role="status" className="empty:hidden">
          {empty ? (
            <Alert variant="warning">
              <TriangleAlert aria-hidden="true" />
              <AlertDescription>
                {t("Nothing is kept for \"{0}\": no conversation and nothing remembered. Check the ID in Conversations, in the Visitor column (for example user:123 or anon:…).", empty.subjectId)}
              </AlertDescription>
            </Alert>
          ) : result ? (
            <Alert>
              <CircleCheck aria-hidden="true" />
              <AlertTitle>{t("Erased: {0}", result.who)}</AlertTitle>
              <AlertDescription>
                <p>{plural(result.erased.deletedConversations, "{0} conversation deleted.", "{0} conversations deleted.")}</p>
                {result.erased.deletedMemories ? <p>{t("What the assistants remembered about this visitor was deleted too.")}</p> : null}
                {result.erased.deletedChannelThreads ? <p>{t("Their address on the channel and its messages were deleted too.")}</p> : null}
              </AlertDescription>
            </Alert>
          ) : null}
        </div>
      </form>
      <Alert variant="info" className="self-start">
        <Info aria-hidden="true" />
        <AlertTitle>{t("What erasing removes")}</AlertTitle>
        <AlertDescription>
          <ul className="list-disc ps-5">
            <li>{t("Every conversation of this visitor, on every site, with its messages and the files sent in it.")}</li>
            <li>{t("What the assistants remember about them.")}</li>
            <li>{t("For a person on a channel (Telegram, WhatsApp): their address and the channel's messages.")}</li>
          </ul>
          <p className="mt-2">{t("It cannot be undone. The audit log records that the data was erased, and by whom. Exports already downloaded are not affected.")}</p>
        </AlertDescription>
      </Alert>
      {found ? (
        <ConfirmErase
          preview={found}
          onClose={() => check.reset()}
          onErased={(erased) => {
            setResult({ who: found.subjectId, erased });
            setSubject("");
            check.reset();
            requestAnimationFrame(() => field.current?.focus());
          }}
        />
      ) : null}
    </div>
  );
}

/** Says exactly what goes, and erases only once the word is typed. */
function ConfirmErase({ preview: p, onClose, onErased }: { preview: ErasePreview & { more: boolean }; onClose: () => void; onErased: (r: Erased) => void }) {
  const { t, plural, lang } = useI18n();
  const word = t("ERASE");
  const [typed, setTyped] = React.useState("");
  const erase = useMutation({
    mutationFn: () => api<Erased>(`/v1/admin/subjects/${encodeURIComponent(p.subjectId)}`, { method: "DELETE" }),
    onSuccess: onErased,
  });
  const ok = confirmed(typed, word);
  // The day on the reader's calendar.
  const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(lang, { day: "numeric", month: "long", year: "numeric" }) : "");
  const conversations = p.more
    ? t("At least {0} conversations", formats(lang).num(p.conversations))
    : plural(p.conversations, "{0} conversation", "{0} conversations");
  return (
    <Dialog open onOpenChange={(o) => o || erase.isPending || onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ok && !erase.isPending) erase.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("Erase the data of {0}?", p.subjectId)}</DialogTitle>
            <DialogDescription>{t("This is deleted for good, on every site:")}</DialogDescription>
          </DialogHeader>
          <ul className="list-disc ps-5 text-sm" aria-label={t("What is deleted")}>
            {p.conversations ? (
              <li>
                {p.from && p.to && day(p.from) !== day(p.to)
                  ? t("{0}, from {1} to {2}, with their messages and files", conversations, day(p.from), day(p.to))
                  : t("{0}, of {1}, with their messages and files", conversations, day(p.to))}
              </li>
            ) : (
              <li>{t("No conversation")}</li>
            )}
            {p.memories ? <li>{plural(p.memories, "{0} thing the assistants remember about this visitor", "{0} things the assistants remember about this visitor")}</li> : null}
            {p.channel ? <li>{t("Their address on the channel and the channel's messages")}</li> : null}
          </ul>
          <Field>
            <FieldLabel htmlFor="settings-erase-confirm">{t("To confirm, type {0}", word)}</FieldLabel>
            <Input id="settings-erase-confirm" autoComplete="off" spellCheck={false} autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} />
          </Field>
          {erase.isError ? <ErrorNotice error={erase.error} /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={erase.isPending}>
              {t("Cancel")}
            </Button>
            <Button type="submit" variant="destructive" disabled={!ok || erase.isPending}>
              {erase.isPending ? <Spinner aria-hidden="true" /> : null}
              {t("Erase for good")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
