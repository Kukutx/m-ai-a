/**
 * The models connected here, one card each: its name and kind, whether it is in use, where its data goes, what it
 * answers for and the rest of what the classic table showed (its key's last characters, prices, last day of use, how
 * its answers are marked as AI-generated). «Test» and «Edit» are at hand; «Disconnect» is in the card's menu and asks
 * first.
 */
import * as React from "react";
import type { ModelConnection } from "@m-ai-a/protocol";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Ellipsis } from "lucide-react";
import { aliasName, endDate, markingLabel, presetLabel, presetOf, price, stateOf } from "./modelWords";
import { Place } from "./Place";

export type ConnectionAction = "test" | "edit" | "disconnect";

export function ConnectionList({
  connections,
  write,
  regionReset,
  onAction,
}: {
  connections: readonly ModelConnection[];
  write: boolean;
  /** Connections whose region set by hand went back to automatic at their last save: said once, in their card. */
  regionReset: ReadonlySet<string>;
  onAction: (action: ConnectionAction, c: ModelConnection, from: HTMLElement | null) => void;
}) {
  const { t } = useI18n();
  return (
    <ul className="grid gap-4 xl:grid-cols-2" aria-label={t("Models connected here")}>
      {connections.map((c) => (
        <li key={c.id} className="min-w-0">
          <ConnectionCard connection={c} write={write} regionReset={regionReset.has(c.id)} onAction={onAction} />
        </li>
      ))}
    </ul>
  );
}

function ConnectionCard({
  connection: c,
  write,
  regionReset,
  onAction,
}: {
  connection: ModelConnection;
  write: boolean;
  regionReset: boolean;
  onAction: (action: ConnectionAction, c: ModelConnection, from: HTMLElement | null) => void;
}) {
  const { t, lang } = useI18n();
  const menu = React.useRef<HTMLButtonElement>(null);
  const state = stateOf(c);
  const end = endDate({ t, lang }, c);
  const priced = c.inputPricePerMillion != null || c.outputPricePerMillion != null;
  const titleId = React.useId();
  return (
    <Card size="sm" className="h-full" role="group" aria-labelledby={titleId}>
      <CardHeader className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <CardTitle id={titleId} className="break-words" dir="auto">
            {c.name}
          </CardTitle>
          <span className="text-sm text-muted-foreground">{presetLabel(t, presetOf(c))}</span>
        </div>
        <Badge variant={state === "on" ? "success" : state === "off" ? "neutral" : "warning"}>
          <BadgeDot />
          {state === "on" ? t("In use") : state === "off" ? t("Off") : t("Key not readable")}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <dl className="grid gap-x-4 gap-y-2.5 text-sm sm:grid-cols-[auto_1fr]">
          <Fact name={t("Where the data goes")}>
            <Place of={c} explain />
            {regionReset ? <p className="mt-1 text-muted-foreground">{t("Region back to Automatic: the address or model changed.")}</p> : null}
          </Fact>
          <Fact name={t("Model")}>
            <span className="font-mono text-xs break-all">{c.model}</span>
            {c.vision ? <span className="ms-2 text-muted-foreground">· {t("sees images")}</span> : null}
          </Fact>
          <Fact name={t("Answers for")}>
            <span className="flex flex-wrap gap-1.5">
              {c.aliases.map((a) => (
                <Badge key={a} variant="outline">
                  {aliasName(t, a)}
                </Badge>
              ))}
            </span>
          </Fact>
          {c.baseUrl ? (
            <Fact name={t("Address")}>
              <span className="font-mono text-xs break-all">{c.baseUrl}</span>
            </Fact>
          ) : null}
          <Fact name={t("API key")}>
            {c.apiKeyUnreadable ? (
              <span className="text-destructive">{c.enabled ? t("Not readable: enter it again with Edit.") : t("Key not readable: enter it again.")}</span>
            ) : c.hasApiKey ? (
              t("Saved, ending in …{0}", c.apiKeyHint ?? "••••")
            ) : (
              <span className="text-muted-foreground">{t("No API key")}</span>
            )}
          </Fact>
          {priced ? (
            <Fact name={t("Price per million tokens")}>{t("{0} in, {1} out", price(lang, c.inputPricePerMillion), price(lang, c.outputPricePerMillion))}</Fact>
          ) : null}
          {end ? (
            <Fact name={t("Available until")}>
              <span className={end.tone === "error" ? "text-destructive" : end.tone === "warning" ? "font-medium text-warning" : undefined}>{end.text}</span>
            </Fact>
          ) : null}
          <Fact name={t("Marked as AI-generated")}>{markingLabel(t, c.outputMarking)}</Fact>
        </dl>
        {write ? (
          <div className="mt-auto flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button variant="outline" size="sm" className="pointer-coarse:min-h-(--target-touch)" aria-label={t("Test {0}", c.name)} onClick={(e) => onAction("test", c, e.currentTarget)}>
              {t("Test")}
            </Button>
            <Button variant="outline" size="sm" className="pointer-coarse:min-h-(--target-touch)" aria-label={t("Edit {0}", c.name)} onClick={(e) => onAction("edit", c, e.currentTarget)}>
              {t("Edit")}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button ref={menu} variant="ghost" size="icon-sm" className="pointer-coarse:size-(--target-touch)" aria-label={t("More actions for {0}", c.name)}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem variant="destructive" onSelect={() => onAction("disconnect", c, menu.current)}>
                  {t("Disconnect")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:col-span-2 sm:grid-cols-subgrid">
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}
