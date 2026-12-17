/**
 * Which model answers first, for each type of work (views/models.js aliasChain): the models in the order they are
 * tried, each with where its data goes, then the ones left out and why. With config:write the arrows move a model and
 * a switch leaves one of the server's models out of the type; each change is saved at once, with the revision of the
 * order it was made on, so a change made on an order someone else changed meanwhile is refused and the order is shown
 * again as saved. The keyboard stays on the control that was used, and the change is said in words.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ModelAliasInfo, ModelConnection, SearchModelInfo } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { Label } from "@m-ai-a/ui/components/label";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Switch } from "@m-ai-a/ui/components/switch";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ArrowDown, ArrowUp, Info, RotateCcw } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { changedMeanwhile, ErrorNotice } from "../../shell/ErrorNotice";
import { aliasInfo, aliasName, usualAlias } from "./modelWords";
import { chainOf, lastAnswering, moveBody, useBody, type Chain, type Deployment, type Notice, type OrderBody } from "./order";
import { Place } from "./Place";

export function OrderSection({
  aliases,
  connections,
  write,
  onChanged,
}: {
  aliases: readonly ModelAliasInfo[];
  connections: readonly ModelConnection[];
  write: boolean;
  onChanged: () => void;
}) {
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {aliases.map((info) => (
        <AliasCard key={info.alias} info={info} connections={connections} write={write} onChanged={onChanged} />
      ))}
    </div>
  );
}

/** What a change was, to say it once saved and to give the keyboard back to its control. */
interface Change {
  /** The control to focus once the order is drawn again (`data-focus`). */
  focus: string;
  /** What to say once saved. */
  said: (chain: Chain) => string;
}

function AliasCard({ info, connections, write, onChanged }: { info: ModelAliasInfo; connections: readonly ModelConnection[]; write: boolean; onChanged: () => void }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const chain = chainOf(info, connections);
  const card = React.useRef<HTMLDivElement>(null);
  const [said, setSaid] = React.useState("");
  /** A change refused because someone else changed the order meanwhile. */
  const [overtaken, setOvertaken] = React.useState(false);
  const pending = React.useRef<Change | null>(null);
  const titleId = React.useId();

  const nameOf = (d: Deployment) => (d.provider === "builtin" ? t("Quotes only") : (connections.find((c) => c.id === d.id)?.name ?? d.model));

  const save = useMutation({
    mutationFn: (change: { body: OrderBody | null; reset?: boolean } & Change) =>
      change.reset
        ? api(`/v1/admin/model-orders/${encodeURIComponent(info.alias)}`, { method: "DELETE" })
        : api(`/v1/admin/model-orders/${encodeURIComponent(info.alias)}`, { method: "PUT", body: change.body }),
    onMutate: (change) => {
      pending.current = change;
      setSaid("");
      setOvertaken(false);
    },
    onError: (err) => {
      if (changedMeanwhile(err)) setOvertaken(true);
    },
    // The order is shown again as the server has it, also when the save failed (the error is shown too).
    onSettled: async (_data, err) => {
      await queryClient.invalidateQueries({ queryKey: key("models") });
      if (!err) onChanged();
    },
  });

  // Once the order is drawn again after a change: the keyboard goes back to the control used (a disabled arrow, at
  // the top or the bottom, hands over to the other one), and the change is said.
  React.useEffect(() => {
    const change = pending.current;
    if (!change || save.isPending) return;
    pending.current = null;
    if (!save.isError) setSaid(change.said(chain));
    const root = card.current;
    if (!root) return;
    const target = [...root.querySelectorAll<HTMLElement>("[data-focus]")].find((el) => el.dataset.focus === change.focus);
    const usable = target && !target.matches(":disabled") ? target : target?.parentElement?.querySelector<HTMLElement>("button:not(:disabled)");
    (usable ?? root.querySelector<HTMLElement>("button:not(:disabled), [role=switch]:not(:disabled)"))?.focus();
  }, [info, save.isPending, save.isError]);

  const run = (change: { body: OrderBody | null; reset?: boolean } & Change) => {
    if (save.isPending || (!change.reset && !change.body)) return;
    save.mutate(change);
  };

  const move = (d: Deployment, i: number, to: number, dir: "up" | "down") =>
    run({
      body: moveBody(chain, i, to),
      focus: `${d.id}:${dir}`,
      said: (c) => t("{0} is now number {1} of {2}.", nameOf(d), c.used.findIndex((x) => x.id === d.id) + 1, c.used.length),
    });
  const use = (d: Deployment, on: boolean) =>
    run({
      body: useBody(chain, d, on),
      focus: `${d.id}:use`,
      said: () => (on ? t("{0} is used for this type again.", nameOf(d)) : t("{0} is no longer used for this type.", nameOf(d))),
    });

  const info_ = aliasInfo(t, info.alias);
  return (
    <Card ref={card} size="sm" aria-labelledby={titleId} role="region" aria-busy={save.isPending || undefined}>
      <CardHeader>
        <CardTitle id={titleId} className="flex flex-wrap items-center gap-2">
          {aliasName(t, info.alias)}
          {usualAlias(info.alias) ? null : <Badge variant="neutral">{t("type made here")}</Badge>}
          {save.isPending ? <Spinner aria-hidden="true" /> : null}
        </CardTitle>
        {info_ ? <CardDescription>{info_}</CardDescription> : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ol className="flex flex-col divide-y rounded-lg border" aria-label={t("Order of the models for {0}", aliasName(t, info.alias))}>
          {chain.used.map((d, i) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
              <Position n={i + 1} />
              <ModelName d={d} name={nameOf(d)} chain={chain} />
              {write ? (
                <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
                  {d.connected ? null : <UseSwitch d={d} name={nameOf(d)} on alone={lastAnswering(chain, d)} onChange={(on) => use(d, on)} />}
                  {chain.used.length > 1 ? (
                    <span className="flex gap-1">
                      <Button
                        variant="outline"
                        size="icon"
                        className="pointer-coarse:size-(--target-touch)"
                        data-focus={`${d.id}:up`}
                        disabled={i === 0}
                        aria-label={t("Move {0} up", nameOf(d))}
                        title={t("Move {0} up", nameOf(d))}
                        onClick={() => move(d, i, i - 1, "up")}
                      >
                        <ArrowUp aria-hidden="true" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        className="pointer-coarse:size-(--target-touch)"
                        data-focus={`${d.id}:down`}
                        disabled={i === chain.used.length - 1}
                        aria-label={t("Move {0} down", nameOf(d))}
                        title={t("Move {0} down", nameOf(d))}
                        onClick={() => move(d, i, i + 1, "down")}
                      >
                        <ArrowDown aria-hidden="true" />
                      </Button>
                    </span>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
          {chain.last.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
              <Position n={chain.used.length + 1} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium text-heading">{t("Quotes only")}</span>
                <span className="text-sm text-muted-foreground">{t("Answers with passages from your knowledge, without a model. Always last.")}</span>
              </div>
            </li>
          ))}
        </ol>

        {chain.unused.length ? (
          <Apart title={t("Not used for this type")}>
            {chain.unused.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
                <ModelName d={d} name={nameOf(d)} chain={chain} muted />
                {write ? (
                  <div className="ms-auto">
                    <UseSwitch d={d} name={nameOf(d)} on={false} alone={false} onChange={(on) => use(d, on)} />
                  </div>
                ) : null}
              </li>
            ))}
          </Apart>
        ) : null}
        {chain.dropped.length ? (
          <Apart title={t("Not used: outside your network and not approved for confidential data")}>
            {chain.dropped.map((d) => (
              <li key={d.id} className="p-3">
                <ModelName d={d} name={nameOf(d)} chain={chain} muted />
              </li>
            ))}
          </Apart>
        ) : null}
        {chain.keyless.length ? (
          <Apart title={t("Not used until its key is entered again")}>
            {chain.keyless.map((c) => (
              <li key={c.id} className="flex flex-col gap-1 p-3">
                <span className="font-medium text-muted-foreground">{c.name}</span>
                <span className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="neutral">{t("connected here")}</Badge>
                  <Place of={c} />
                  <Badge variant="warning">{t("key not readable")}</Badge>
                </span>
              </li>
            ))}
          </Apart>
        ) : null}

        {chain.notices.map((n) => (
          <Alert key={n} variant="warning" role="status">
            <Info />
            <AlertDescription>{noticeText(t, n)}</AlertDescription>
          </Alert>
        ))}

        <SearchModels search={info.search} />

        {/* Said once saved; a refusal is said where it happened. */}
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground empty:hidden">
          {said}
        </p>
        {overtaken ? (
          <Alert variant="warning" role="alert">
            <Info />
            <AlertDescription>{t("Someone else changed this order meanwhile, so your change was not saved. It is shown as saved now: make your change again if it is still needed.")}</AlertDescription>
          </Alert>
        ) : save.isError ? (
          <ErrorNotice error={save.error} />
        ) : null}

        {write && chain.ordered ? (
          <div>
            <Button
              variant="ghost"
              data-focus="reset"
              onClick={() => run({ body: null, reset: true, focus: "reset", said: () => t("Back to the usual order: models connected here first, then the server's own.") })}
            >
              <RotateCcw aria-hidden="true" />
              {t("Back to the usual order")}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Position({ n }: { n: number }) {
  return (
    <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-primary tabular-nums">
      {n}
    </span>
  );
}

/** A model in the order: its name, where it comes from, where its data goes, and why it may not answer. */
function ModelName({ d, name, chain, muted = false }: { d: Deployment; name: string; chain: Chain; muted?: boolean }) {
  const { t } = useI18n();
  const off = muted || !d.available || chain.refused.has(d.id);
  return (
    <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
      <span className={off ? "font-medium break-words text-muted-foreground" : "font-medium break-words text-heading"} dir="auto">
        {name}
      </span>
      {name !== d.model ? <span className="font-mono text-xs break-all text-muted-foreground">{d.model}</span> : null}
      <span className="flex flex-wrap items-center gap-1.5">
        <Badge variant="neutral">{d.connected ? t("connected here") : t("server configuration")}</Badge>
        <Place of={d} />
        {d.available ? null : <Badge variant="warning">{t("not configured")}</Badge>}
        {chain.refused.has(d.id) ? <Badge variant="warning">{t("cannot be called")}</Badge> : null}
        {chain.unreadable.has(d.id) ? <Badge variant="warning">{t("key not readable")}</Badge> : null}
      </span>
    </div>
  );
}

/** «Use for this type», for the server's own models (those connected here choose their types in their form). */
function UseSwitch({ d, name, on, alone, onChange }: { d: Deployment; name: string; on: boolean; alone: boolean; onChange: (on: boolean) => void }) {
  const { t } = useI18n();
  const id = React.useId();
  return (
    <span className="flex flex-col items-end gap-0.5">
      <span className="flex items-center gap-2">
        <Switch
          id={id}
          checked={on}
          disabled={alone}
          data-focus={`${d.id}:use`}
          aria-label={t("Use {0} for this type", name)}
          aria-describedby={alone ? `${id}-why` : undefined}
          onCheckedChange={onChange}
        />
        <Label htmlFor={id} variant="option" className="pointer-coarse:min-h-(--target-touch)">
          {t("Use for this type")}
        </Label>
      </span>
      {alone ? (
        <span id={`${id}-why`} className="text-xs text-muted-foreground">
          {t("At least one model must answer for this type.")}
        </span>
      ) : null}
    </span>
  );
}

function Apart({ title, children }: { title: string; children: React.ReactNode }) {
  const id = React.useId();
  return (
    <div className="flex flex-col gap-1.5">
      <h3 id={id} className="text-sm font-medium text-muted-foreground">
        {title}
      </h3>
      <ul aria-labelledby={id} className="flex flex-col divide-y rounded-lg border border-dashed">
        {children}
      </ul>
    </div>
  );
}

function noticeText(t: (s: string) => string, n: Notice): string {
  switch (n) {
    case "order_ignored":
      return t("The saved order leaves no model that can answer now, so the usual order is used.");
    case "private_outside_only":
      return t("No model on your network is left for this type: its data goes to the outside services approved for confidential data.");
    case "refused_outbound":
      return `${t("This server does not call addresses on your network: ask whoever manages the server to set OUTBOUND_ALLOW_PRIVATE_NETWORKS=true.")} ${t("Until then the models marked \"cannot be called\" never answer.")}`;
    case "refused_address":
      return t("This server never calls the address of a model marked \"cannot be called\" (for example a cloud metadata service): give it another address.");
    case "private_outside_first":
      return t("By the saved order an outside service approved for confidential data answers this type first. Put a model on your network first, unless your data protection officer wants otherwise.");
  }
}

/** The search models of this type: where they send the text, and whether this type goes without them. */
function SearchModels({ search }: { search: ModelAliasInfo["search"] }) {
  const { t } = useI18n();
  if (!search || (!search.embeddings && !search.reranker)) return null;
  const item = (m: SearchModelInfo | null, kind: string) =>
    m ? (
      <li className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-muted-foreground">{kind}:</span>
        <span className="font-mono text-xs break-all">{m.model}</span>
        <Place of={m} />
        {m.used ? null : (
          <Badge variant="warning" title={t("Private uses only models on your network or approved for confidential data, so search goes without this one.")}>
            {t("not used for this type")}
          </Badge>
        )}
      </li>
    ) : null;
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium text-muted-foreground">{t("Search models")}</span>
      <ul className="flex flex-col gap-1.5">
        {item(search.embeddings, t("Search by meaning"))}
        {item(search.reranker, t("Reranking"))}
      </ul>
    </div>
  );
}
