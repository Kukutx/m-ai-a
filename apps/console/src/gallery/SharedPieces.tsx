/**
 * The pieces the pages share, with made-up values: the kit's text area, native select, tabs, charts and the question
 * before leaving unsaved changes; the console's error notice, readiness list and language tabs. The readiness list's
 * buttons call the server for a widget that does not exist: they show how a refusal reads.
 */
import * as React from "react";
import type { AdminDefaults, WidgetReadiness } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { ProgressRing, Sparkline, TrendChart, TrendLegend } from "@m-ai-a/ui/components/chart";
import { Field, FieldDescription, FieldError, FieldLabel } from "@m-ai-a/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@m-ai-a/ui/components/tabs";
import { Textarea } from "@m-ai-a/ui/components/textarea";
import { useUnsavedChanges } from "@m-ai-a/ui/components/unsaved-changes";
import { useI18n } from "@m-ai-a/ui/i18n";
import { useInstallation } from "../languages/installation";
import { LanguageTabs, useLanguageTabs } from "../languages/LanguageTabs";
import { ReadinessList } from "../readiness/ReadinessList";
import { ApiError } from "../session/api";
import { ErrorNotice } from "../shell/ErrorNotice";
import { Group, Row } from "./parts";

const DAYS = ["Dec 2", "Dec 3", "Dec 4", "Dec 5", "Dec 6", "Dec 7", "Dec 8", "Dec 9", "Dec 10", "Dec 11", "Dec 12", "Dec 13", "Dec 14", "Dec 15"];
const CONVERSATIONS = [38, 52, 47, 61, 58, 22, 19, 64, 70, 66, 73, 69, 25, 31];
const HANDOFFS = [4, 6, 5, 8, 7, 2, 1, 7, 9, 6, 8, 7, 2, 3];

const READINESS: WidgetReadiness = {
  widgetId: "wgt_gallery",
  widgetName: "Front desk",
  assistantId: "ast_gallery",
  assistantName: "Town assistant",
  ready: false,
  open: { blocking: 1, advice: 1 },
  checkedAt: "2026-12-15T09:30:00Z",
  items: [
    { id: "allowed_websites", severity: "blocking", state: "todo", manual: false, confirmable: false, tags: [], reason: null, params: {}, fix: { page: "widgets", id: "wgt_gallery" }, confirmation: null, fingerprint: null, revision: 0 },
    { id: "privacy_notice", severity: "advice", state: "todo", manual: true, confirmable: true, tags: [], reason: null, params: {}, fix: { page: "widgets", id: "wgt_gallery" }, confirmation: null, fingerprint: "f1", revision: 2 },
    {
      id: "ai_disclosure",
      severity: "blocking",
      state: "confirmed",
      manual: true,
      confirmable: true,
      tags: [],
      reason: null,
      params: {},
      fix: { page: "widgets", id: "wgt_gallery" },
      confirmation: { by: "Ada Rossi", at: "2026-12-14T16:05:00Z", note: "The notice is in the widget's greeting.", scope: "widget" },
      fingerprint: "f2",
      revision: 3,
    },
  ],
};

export function SharedPieces() {
  return (
    <>
      <FormControls />
      <Group title="Tabs">
        <Tabs defaultValue="general">
          <TabsList>
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="texts">Texts</TabsTrigger>
            <TabsTrigger value="privacy">Privacy</TabsTrigger>
          </TabsList>
          <TabsContent value="general">
            <p className="text-sm">TabsContent · General</p>
          </TabsContent>
          <TabsContent value="texts">
            <p className="text-sm">TabsContent · Texts</p>
          </TabsContent>
          <TabsContent value="privacy">
            <p className="text-sm">TabsContent · Privacy</p>
          </TabsContent>
        </Tabs>
      </Group>
      <Group title="Tabs · a row longer than its place">
        <Tabs defaultValue="Answers">
          <TabsList>
            {["Overview", "People", "Websites", "Answers", "Support access", "Conversations", "Notifications", "Settings"].map((x) => (
              <TabsTrigger key={x} value={x}>
                {x}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </Group>
      <Charts />
      <LeavePrompt />
      <Errors />
      <Group title="ReadinessList">
        <ReadinessList readiness={READINESS} />
      </Group>
      <Languages />
    </>
  );
}

function FormControls() {
  const { t } = useI18n();
  return (
    <Group title="Textarea · NativeSelect">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="gallery-textarea">Textarea</FieldLabel>
          <Textarea id="gallery-textarea" defaultValue={t("Check the connection and try again.")} aria-describedby="gallery-textarea-hint" />
          <FieldDescription id="gallery-textarea-hint">FieldDescription</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="gallery-select">NativeSelect</FieldLabel>
          <NativeSelect id="gallery-select" defaultValue="30">
            {[7, 30, 90].map((d) => (
              <NativeSelectOption key={d} value={String(d)}>
                {t("{0} days", d)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field data-invalid>
          <FieldLabel htmlFor="gallery-textarea-invalid">Textarea · aria-invalid</FieldLabel>
          <Textarea id="gallery-textarea-invalid" aria-invalid aria-describedby="gallery-textarea-invalid-error" defaultValue="" />
          <FieldError id="gallery-textarea-invalid-error">FieldError: says what is wrong, beside the red border.</FieldError>
        </Field>
        <Field data-disabled>
          <FieldLabel htmlFor="gallery-select-disabled">NativeSelect · disabled</FieldLabel>
          <NativeSelect id="gallery-select-disabled" disabled defaultValue="7">
            <NativeSelectOption value="7">{t("{0} days", 7)}</NativeSelectOption>
          </NativeSelect>
        </Field>
      </div>
    </Group>
  );
}

function Charts() {
  const { lang } = useI18n();
  const series = [
    { label: "Conversations", values: CONVERSATIONS, tone: "main" as const },
    { label: "Handed to a person", values: HANDOFFS, tone: "second" as const },
  ];
  return (
    <Group title="Sparkline · ProgressRing · TrendChart · TrendLegend">
      <Row>
        <Sparkline values={CONVERSATIONS.slice(-7)} />
        <Sparkline values={[0, 0, 0, 0, 0, 0, 0]} />
        <ProgressRing value={0.87} />
        <ProgressRing value={0.04} />
        <ProgressRing value={null} />
        {/* More is worse (questions without an answer): never the accent of a good score. */}
        <ProgressRing value={0.62} tone="attention" />
      </Row>
      <Card>
        <CardHeader>
          <CardTitle>TrendChart</CardTitle>
          <CardAction className="row-span-1">
            <Badge variant="neutral">CardAction</Badge>
          </CardAction>
          <TrendLegend series={series} />
        </CardHeader>
        <CardContent>
          <TrendChart
            label="TrendChart: the arrow keys read each day."
            series={series}
            days={DAYS}
            formatCount={(n) => n.toLocaleString(lang)}
            describe={(i) => `${DAYS[i]}: ${CONVERSATIONS[i]} conversations, ${HANDOFFS[i]} handed to a person.`}
            tip={(i) => ({ title: DAYS[i]!, lines: [`Conversations: ${CONVERSATIONS[i]}`, `Handed to a person: ${HANDOFFS[i]}`, `Neither: ${CONVERSATIONS[i]! - HANDOFFS[i]!}`] })}
          />
        </CardContent>
      </Card>
    </Group>
  );
}

/** A panel with a text: Close asks first while the text is changed. */
function LeavePrompt() {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(true);
  const [text, setText] = React.useState("");
  const unsaved = useUnsavedChanges(open && text !== "");
  return (
    <Group title="useUnsavedChanges · leave prompt">
      {open ? (
        <Card size="sm">
          <CardContent>
            <Field>
              <FieldLabel htmlFor="gallery-unsaved">Type something, then Close</FieldLabel>
              <Textarea id="gallery-unsaved" value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
          </CardContent>
          <CardFooter>
            <Button variant="outline" onClick={() => unsaved.leave(() => setOpen(false))}>
              {t("Cancel")}
            </Button>
          </CardFooter>
        </Card>
      ) : (
        <Row>
          <Button
            variant="outline"
            onClick={() => {
              setText("");
              setOpen(true);
            }}
          >
            Open again
          </Button>
        </Row>
      )}
      {unsaved.prompt}
    </Group>
  );
}

function Errors() {
  const changed = new ApiError(409, "conflict", "changed", undefined, "revision mismatch");
  const refused = new ApiError(400, "bad_request", undefined, [{ path: "name", code: "too_big", origin: "string", maximum: 80, message: "Too big" }] as unknown as Record<string, unknown>, "Invalid");
  return (
    <Group title="ErrorNotice">
      <ErrorNotice title="ErrorNotice · 409 changed" error={changed} />
      <ErrorNotice title="ErrorNotice · labels" error={refused} labels={{ name: "Widget name" }} />
      <ErrorNotice error={new ApiError(0, "unreachable", undefined, undefined, "Failed to fetch")} />
    </Group>
  );
}

function Languages() {
  const installation = useInstallation().data;
  const { tab, onTab } = useLanguageTabs();
  // Enough languages that the tabs wrap on a phone (rows of tabs, close together).
  const [codes, setCodes] = React.useState<string[]>(["en", "de", "fr", "es"]);
  const field = (code: string) => (
    <Field>
      <FieldLabel htmlFor={`gallery-greeting-${code}`}>Greeting</FieldLabel>
      <Textarea id={`gallery-greeting-${code}`} defaultValue={code === "main" ? "Buongiorno! Come posso aiutarti?" : ""} />
    </Field>
  );
  return (
    <Group title="LanguageTabs">
      <LanguageTabs
        legend="Texts visitors read"
        installation={installation ?? ({ language: "it", languages: [{ code: "it", name: "Italiano" }, { code: "en", name: "English" }, { code: "de", name: "Deutsch" }] } as unknown as AdminDefaults)}
        mainLanguage="it"
        codes={codes}
        main={field("main")}
        version={field}
        missing={() => 1}
        onAdd={(code) => setCodes((c) => [...c, code])}
        onRemove={(code) => setCodes((c) => c.filter((x) => x !== code))}
        tab={tab}
        onTab={onTab}
      />
    </Group>
  );
}
