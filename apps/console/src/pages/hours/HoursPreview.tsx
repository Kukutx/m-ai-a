/**
 * What the hours on the form do, before they are saved: whether the team answers now and until when or from when, the
 * next seven days with the special days among them, and what a visitor who asks for a person outside the hours is
 * told. Computed with the server's own clock (the protocol's hoursStatus), in the schedule's time zone.
 */
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { useI18n } from "@m-ai-a/ui/i18n";
import type { OperatorHours } from "@m-ai-a/protocol";
import type { HoursForm } from "./hoursForm";
import { agenda, rangesLine, stateWords, statusAt, visitorWords } from "./hoursWords";

export function HoursPreview({ form, hours, blocked, dirty, now }: { form: HoursForm; hours: OperatorHours | null; blocked: boolean; dirty: boolean; now: Date }) {
  const { t, lang } = useI18n();
  const w = { t, lang };
  const state = hours ? statusAt(hours, now) : null;
  const words = hours && state ? stateWords(w, state, hours.timeZone, now) : null;
  return (
    <Card aria-labelledby="hours-preview-title">
      <CardHeader>
        <CardTitle id="hours-preview-title" role="heading" aria-level={2}>
          {t("Preview")}
        </CardTitle>
        <CardDescription>{dirty ? t("With your changes, not saved yet.") : t("As saved.")}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-5">
          {form.always ? (
            <div className="flex flex-col gap-2">
              <div>
                <Badge variant="success">
                  <BadgeDot />
                  {t("Always open")}
                </Badge>
              </div>
              <p className="text-sm">{t("Requests for a person come in at any hour. The chat never says that the team is out.")}</p>
            </div>
          ) : blocked || !hours || !words ? (
            <p className="text-sm text-muted-foreground">{t("Correct the values marked on the form to see the preview.")}</p>
          ) : (
            <>
              <div className="flex flex-col gap-2" data-testid="hours-now">
                <div>
                  <Badge variant={words.open ? "success" : "neutral"}>
                    <BadgeDot />
                    {words.title}
                  </Badge>
                </div>
                <p className="text-sm">{words.detail}</p>
              </div>
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-heading">{t("Next 7 days")}</h3>
                <ul className="flex flex-col divide-y divide-divider text-sm" aria-label={t("Next 7 days")}>
                  {agenda(w, hours, now).map((d) => (
                    <li key={d.date} className="flex flex-col gap-0.5 py-2 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="font-medium">{d.label}</span>
                        <span className={d.ranges.length ? "tabular-nums" : "text-muted-foreground"}>{d.ranges.length ? rangesLine(d.ranges) : t("Closed")}</span>
                      </div>
                      {d.special ? (
                        <span className="text-muted-foreground">
                          {d.special.note ? t("Special day: {0}", d.special.note) : t("Special day")}
                          {d.special.yearly ? ` · ${t("every year")}` : ""}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold text-heading">{t("Outside these hours")}</h3>
                <p className="text-sm">{visitorWords(w, form.outsideHours, Boolean(form.message.trim()), state && !state.open ? state.opensAt : null, hours.timeZone, now)}</p>
              </div>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
