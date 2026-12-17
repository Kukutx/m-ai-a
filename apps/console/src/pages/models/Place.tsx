/**
 * Where a model sends and processes the data, shown next to every model: whether it stays in the EU (a badge in the
 * colour of its state) and whether it goes to an outside service or stays on your network, each with its sentence
 * in words for screen readers and in the tip, and, where there is room, under the badges.
 */
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { useI18n } from "@m-ai-a/ui/i18n";
import { placeWords } from "./modelWords";

interface Placed {
  location?: "network" | "external" | undefined;
  trustedPrivate?: boolean | undefined;
  region?: "eu" | "non_eu" | "unknown" | undefined;
  regionAuto?: boolean | undefined;
}

/** The two badges, side by side; `explain`: the sentences under them too. */
export function Place({ of: d, explain = false }: { of: Placed; explain?: boolean }) {
  const { t } = useI18n();
  const w = placeWords(t, d);
  if (!w.region && !w.location) return null;
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <span className="inline-flex flex-wrap items-center gap-1.5">
        {w.region ? (
          <Badge variant={w.region.tone} title={w.region.detail}>
            <BadgeDot />
            {w.region.text}
          </Badge>
        ) : null}
        {w.location ? (
          <Badge variant="outline" className="whitespace-normal" title={w.location.detail}>
            {w.location.text}
          </Badge>
        ) : null}
      </span>
      {explain ? (
        <span className="text-sm text-muted-foreground">{[w.region?.detail, w.location?.detail].filter(Boolean).join(" ")}</span>
      ) : null}
    </span>
  );
}
