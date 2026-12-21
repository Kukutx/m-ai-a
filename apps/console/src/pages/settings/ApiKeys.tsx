/**
 * API keys: the list, «New key» (its secret shown once, to copy), renaming and revoking. Keys with full admin access
 * hold every permission: only an Owner creates, renames or revokes them. The key in use is not revoked here (the
 * server refuses it): sign in another way first.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ApiKey } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { Label } from "@m-ai-a/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { Check, Copy, Ellipsis, KeyRound, Plus, TriangleAlert } from "lucide-react";
import { api } from "../../session/api";
import { useSession } from "../../session/session";
import { DataTable, type Column } from "../../shell/DataTable";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { useCopy } from "../../signin/TotpEnrolment";
import { dateTime } from "../../words";
import { SelectField, TextField } from "../../shell/formFields";
import { groupList, groupsProblem, keyAccessTags, type KeyAccess } from "./model";

const SCOPES: Record<string, string> = { mcp: msg("Knowledge for AI tools (MCP)"), admin: msg("Full admin access") };
const ACCESS: Record<string, string> = { public: msg("Everyone"), users: msg("Anyone signed in") };

type Open = { kind: "new" } | { kind: "rename"; key: ApiKey } | { kind: "revoke"; key: ApiKey };

export function ApiKeys({ keys, queryKey }: { keys: ApiKey[]; queryKey: readonly unknown[] }) {
  const { t, lang } = useI18n();
  const { state } = useSession();
  const me = state.status === "signed-in" ? state.me : null;
  const owner = me?.role === "owner";
  /** Keys with full admin access hold every permission: only an Owner changes them. */
  const ownerOnly = (k: ApiKey) => k.scopes.includes("admin") && !owner;
  const inUse = (k: ApiKey) => me?.type === "api_key" && me.id === k.id;
  const [open, setOpen] = React.useState<Open | null>(null);
  /** Where the focus goes back when a dialog closes: what opened it (a row's menu, or New key). */
  const back = React.useRef<HTMLElement | null>(null);
  const show = (o: Open, from: HTMLElement | null) => {
    back.current = from;
    setOpen(o);
  };
  const close = () => setOpen(null);
  const returnFocus = (e: Event) => {
    if (back.current?.isConnected) {
      e.preventDefault();
      back.current.focus();
    }
  };
  const newButton = React.useRef<HTMLButtonElement>(null);
  /** What the last action did, for screen readers. */
  const [said, setSaid] = React.useState("");

  const columns: Column<ApiKey>[] = [
    {
      head: t("Name"),
      cell: (k) => (
        <>
          <span className="font-medium" dir="auto">
            {k.name}
          </span>
          <span className="block font-mono text-xs text-muted-foreground">{k.prefix}…</span>
          {inUse(k) ? <span className="block text-xs text-muted-foreground">{t("This is the key you are signed in with.")}</span> : null}
        </>
      ),
    },
    {
      head: t("Scope"),
      stack: true,
      cell: (k) => (
        <>
          <span className="inline-flex flex-wrap gap-1">
            {k.scopes.map((s) => (
              <Badge key={s} variant="outline">
                {SCOPES[s] ? t(SCOPES[s]) : s}
              </Badge>
            ))}
          </span>
          {k.scopes.includes("mcp") ? <span className="block text-xs text-muted-foreground">{t("access: {0}", k.access.map((a) => (ACCESS[a] ? t(ACCESS[a]) : a)).join(", "))}</span> : null}
        </>
      ),
    },
    { head: t("Created"), cell: (k) => dateTime(lang, k.createdAt) },
    { head: t("Last used"), cell: (k) => (k.lastUsedAt ? dateTime(lang, k.lastUsedAt) : t("never")) },
    {
      head: t("Actions"),
      corner: true,
      cell: (k) =>
        ownerOnly(k) ? (
          <span className="text-xs text-muted-foreground">{t("Only an Owner can change this key.")}</span>
        ) : (
          <KeyMenu name={k.name} canRevoke={!inUse(k)} onRename={(from) => show({ kind: "rename", key: k }, from)} onRevoke={(from) => show({ kind: "revoke", key: k }, from)} />
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-sm text-muted-foreground">{t("Keys let a program use this console's API, or an AI tool read your knowledge (MCP). Each key is shown once, when it is created.")}</p>
        <Button ref={newButton} onClick={(e) => show({ kind: "new" }, e.currentTarget)}>
          <Plus aria-hidden="true" />
          {t("New key")}
        </Button>
      </div>
      {keys.length ? (
        <DataTable label={t("API keys")} rows={keys} rowKey={(k) => k.id} columns={columns} />
      ) : (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <KeyRound aria-hidden="true" className="size-6" />
          {t("No API keys yet.")}
        </div>
      )}
      {open?.kind === "new" ? <NewKeyDialog owner={owner} queryKey={queryKey} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "rename" ? <RenameDialog apiKey={open.key} queryKey={queryKey} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "revoke" ? (
        <RevokeDialog
          apiKey={open.key}
          queryKey={queryKey}
          onClose={close}
          onRevoked={() => setSaid(t("Key revoked."))}
          onCloseAutoFocus={(e) => {
            // The row and its menu are gone: New key takes the focus.
            e.preventDefault();
            (back.current?.isConnected ? back.current : newButton.current)?.focus();
          }}
        />
      ) : null}
      <p role="status" className="sr-only">
        {said}
      </p>
    </div>
  );
}

function KeyMenu({ name, canRevoke, onRename, onRevoke }: { name: string; canRevoke: boolean; onRename: (from: HTMLElement | null) => void; onRevoke: (from: HTMLElement | null) => void }) {
  const { t } = useI18n();
  const trigger = React.useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant="ghost" size="icon-sm" aria-label={t("More actions for {0}", name)}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onRename(trigger.current)}>{t("Rename")}</DropdownMenuItem>
        {canRevoke ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => onRevoke(trigger.current)}>
              {t("Revoke")}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A new key: its form, then its secret, shown once, until the dialog is closed. */
function NewKeyDialog({ owner, queryKey, onClose, onCloseAutoFocus }: { owner: boolean; queryKey: readonly unknown[]; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [name, setName] = React.useState("");
  const scopes = Object.keys(SCOPES).filter((s) => s !== "admin" || owner);
  const [scope, setScope] = React.useState(scopes[0]!);
  const [access, setAccess] = React.useState<KeyAccess>("everyone");
  const [groups, setGroups] = React.useState("");
  const [groupsError, setGroupsError] = React.useState<string | null>(null);
  const [copied, copy] = useCopy();
  const [everCopied, setEverCopied] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const create = useMutation({
    mutationFn: () =>
      api<{ apiKey: ApiKey; key: string }>("/v1/admin/keys", {
        method: "POST",
        body: { name: name.trim(), scopes: [scope], access: scope === "mcp" ? keyAccessTags(access, groupList(groups)) : ["public"] },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });
  const secret = create.data?.key ?? null;
  const dirty = !secret && (name.trim() !== "" || groups.trim() !== "");
  // Closing: the secret not copied yet, or a form typed in, is asked about first.
  const leave = () => (create.isPending ? undefined : (secret && !everCopied) || dirty ? setAsking(true) : onClose());
  const copyButton = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (secret) copyButton.current?.focus();
  }, [secret]);

  return (
    <>
      <Dialog open onOpenChange={(o) => o || leave()}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("New key")}</DialogTitle>
            <DialogDescription>{secret ? t("Key \"{0}\" created.", create.data!.apiKey.name) : t("Name it after the program or tool that will use it.")}</DialogDescription>
          </DialogHeader>
          {secret ? (
            <div className="flex flex-col gap-3">
              <Field>
                <FieldLabel htmlFor="settings-key-secret">{t("API key (shown once)")}</FieldLabel>
                <div className="flex gap-2">
                  <Input id="settings-key-secret" readOnly value={secret} variant="code" onFocus={(e) => e.currentTarget.select()} />
                  <Button
                    ref={copyButton}
                    type="button"
                    variant="outline"
                    onClick={() => {
                      copy(secret);
                      setEverCopied(true);
                    }}
                  >
                    {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                    {copied ? t("Copied") : t("Copy")}
                  </Button>
                </div>
              </Field>
              <Alert variant="warning">
                <TriangleAlert aria-hidden="true" />
                <AlertDescription>
                  {scope === "mcp"
                    ? t("Copy it now into the MCP settings of your AI tool. Whoever has it can read the knowledge this key may read.")
                    : t("Copy it now and keep it somewhere safe, such as a password manager. Whoever has it can change everything in this console.")}
                </AlertDescription>
              </Alert>
              <p role="status" className="sr-only">
                {t("Key created. Copy it now: it is shown only once.")}
              </p>
              <DialogFooter>
                <Button type="button" onClick={leave}>
                  {t("Done")}
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (scope === "mcp" && access === "groups") {
                  const problem = groupsProblem(groupList(groups));
                  if (problem) {
                    setGroupsError(problem.reason === "empty" ? t("Enter at least one group name.") : t("\"{0}\" is not a group name: choose one of the options above.", problem.name));
                    document.getElementById("settings-key-groups")?.focus();
                    return;
                  }
                }
                setGroupsError(null);
                if (!create.isPending) create.mutate();
              }}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField form="key" path="name" label={t("Name")} required maxLength={100} placeholder={t("Key name")} autoFocus value={name} onChange={setName} />
                <SelectField form="key" path="scopes" label={t("Scope")} value={scope} onChange={setScope} options={scopes.map((s) => [s, t(SCOPES[s]!)] as const)} />
              </div>
              {scope === "mcp" ? (
                <FieldSet>
                  <FieldLegend variant="label">{t("Knowledge the key may read")}</FieldLegend>
                  <RadioGroup value={access} onValueChange={(v) => setAccess(v as KeyAccess)}>
                    {(
                      [
                        ["everyone", t("Only the knowledge for everyone")],
                        ["signedIn", t("Also the knowledge for anyone signed in")],
                        ["groups", t("Also the knowledge of these groups")],
                      ] as const
                    ).map(([v, label]) => (
                      <div key={v} className="flex items-center gap-2">
                        <RadioGroupItem id={`settings-key-access-${v}`} value={v} />
                        <Label variant="option" htmlFor={`settings-key-access-${v}`}>
                          {label}
                        </Label>
                      </div>
                    ))}
                  </RadioGroup>
                  {access === "groups" ? (
                    <Field data-invalid={groupsError ? true : undefined}>
                      <Label htmlFor="settings-key-groups">{t("Access groups")}</Label>
                      <Input
                        id="settings-key-groups"
                        name="access"
                        value={groups}
                        maxLength={1000}
                        placeholder="staff, hr"
                        onChange={(e) => setGroups(e.target.value)}
                        aria-describedby={groupsError ? "settings-key-groups-hint settings-key-groups-error" : "settings-key-groups-hint"}
                        aria-invalid={groupsError ? true : undefined}
                      />
                      <FieldDescription id="settings-key-groups-hint">{t("Group names, comma-separated")}</FieldDescription>
                      {groupsError ? (
                        <FieldError id="settings-key-groups-error" role={undefined}>
                          {groupsError}
                        </FieldError>
                      ) : null}
                    </Field>
                  ) : null}
                </FieldSet>
              ) : null}
              {create.isError ? <ErrorNotice error={create.error} /> : null}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={leave}>
                  {t("Cancel")}
                </Button>
                <Button type="submit" disabled={create.isPending}>
                  {create.isPending ? <Spinner aria-hidden="true" /> : null}
                  {t("Create key")}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      {asking ? (
        <Dialog open onOpenChange={(o) => o || setAsking(false)}>
          <DialogContent showCloseButton={false} className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("Please confirm")}</DialogTitle>
              <DialogDescription>{secret ? t("Close without copying the key? It is not shown again.") : t("Close without creating the key? What you typed is lost.")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" autoFocus onClick={() => setAsking(false)}>
                {secret ? t("Back to the key") : t("Keep editing")}
              </Button>
              <Button
                variant={secret ? "destructive" : "default"}
                onClick={() => {
                  setAsking(false);
                  onClose();
                }}
              >
                {t("Close")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

function RenameDialog({ apiKey: k, queryKey, onClose, onCloseAutoFocus }: { apiKey: ApiKey; queryKey: readonly unknown[]; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [name, setName] = React.useState(k.name);
  const rename = useMutation({
    mutationFn: () => api<ApiKey>(`/v1/admin/keys/${k.id}`, { method: "PATCH", body: { name: name.trim() } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => o || rename.isPending || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!rename.isPending) rename.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("Rename \"{0}\"", k.name)}</DialogTitle>
            <DialogDescription>{t("Shown in this list and, while signed in with this key, at the bottom of the menu.")}</DialogDescription>
          </DialogHeader>
          <TextField form="rename" path="name" label={t("Name")} required maxLength={100} autoFocus value={name} onChange={setName} />
          {rename.isError ? <ErrorNotice error={rename.error} /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={rename.isPending || !name.trim()}>
              {rename.isPending ? <Spinner aria-hidden="true" /> : null}
              {t("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RevokeDialog({
  apiKey: k,
  queryKey,
  onClose,
  onRevoked,
  onCloseAutoFocus,
}: {
  apiKey: ApiKey;
  queryKey: readonly unknown[];
  onClose: () => void;
  onRevoked: () => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const revoke = useMutation({
    mutationFn: () => api(`/v1/admin/keys/${k.id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      onRevoked();
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => o || revoke.isPending || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Revoke \"{0}\"?", k.name)}</DialogTitle>
          <DialogDescription>{t("Programs and tools that use this key stop working at once. This cannot be undone: a new key has a new secret.")}</DialogDescription>
        </DialogHeader>
        {revoke.isError ? <ErrorNotice error={revoke.error} /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} autoFocus>
            {t("Cancel")}
          </Button>
          <Button variant="destructive" disabled={revoke.isPending} onClick={() => revoke.mutate()}>
            {revoke.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Revoke")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
