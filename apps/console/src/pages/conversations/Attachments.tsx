/**
 * The images and files a visitor attached, as the classic console shows them: pictures as thumbnails that open
 * larger, files as buttons that save them, under the name the server serves (attachmentName). They are read with the
 * sign-in (session/api.ts `blob`): a thumbnail loads when it comes into view, only a raster image is drawn (anything
 * else is saved as a file), and its picture is let go when it leaves the page.
 */
import * as React from "react";
import type { Attachment } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { useI18n } from "@m-ai-a/ui/i18n";
import { FileText } from "lucide-react";
import { formats } from "../../format";
import { blob, download } from "../../session/api";
import { attachmentName } from "./conversationText";
import { LongText } from "../../shell/LongText";

const path = (conversationId: string, a: Attachment) => `/v1/admin/conversations/${encodeURIComponent(conversationId)}/attachments/${encodeURIComponent(a.id)}`;

export function Attachments({ conversationId, attachments }: { conversationId: string; attachments: readonly Attachment[] | undefined }) {
  const { t } = useI18n();
  if (!attachments?.length) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2" aria-label={t("Attachments")}>
      {attachments.map((raw) => {
        const a = { ...raw, name: attachmentName(raw) };
        return <li key={a.id} className="min-w-0 max-w-full">{a.mediaType.startsWith("image/") ? <Picture path={path(conversationId, a)} attachment={a} /> : <FileButton path={path(conversationId, a)} attachment={a} />}</li>;
      })}
    </ul>
  );
}

/** A file: its name and size; the button saves it. */
function FileButton({ path, attachment: a }: { path: string; attachment: Attachment }) {
  const { t, lang } = useI18n();
  const [failed, setFailed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  // A name of three lines or more has as much room above and below it as at its sides; CSS cannot count lines.
  const words = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    const el = words.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const sized = new ResizeObserver(() => {
      const lines = el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight);
      el.closest("button")?.toggleAttribute("data-tall", lines > 2.5);
    });
    sized.observe(el);
    return () => sized.disconnect();
  }, []);
  if (failed) return <span className="text-sm text-muted-foreground">{t("file unavailable")}</span>;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      wrap
      className="data-tall:py-2.5"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        download(path, a.name || attachmentName({ name: "file", mediaType: a.mediaType }))
          .catch((err: Error) => err.name !== "AbortError" && setFailed(true))
          .finally(() => setBusy(false));
      }}
    >
      {/* The name whole, on as many lines as it needs, the icon by the first. */}
      <span className="flex items-start gap-1.5 text-start">
        <FileText aria-hidden="true" />
        <span ref={words} className="min-w-0 wrap-anywhere">
          {/* Its name is what it shows, after the verb: "Download notes.txt 21 B". */}
          <span className="sr-only">{t("Download")} </span>
          <span dir="auto">
            <LongText>{a.name || t("File")}</LongText>
          </span>{" "}
          <span className="whitespace-nowrap text-muted-foreground">{formats(lang).bytes(a.size)}</span>
        </span>
      </span>
    </Button>
  );
}

type Shown = { url: string } | "waiting" | "file" | "failed";

/** A picture: loaded once it is about to be seen, drawn only when it is a raster image, opened larger on a click. */
function Picture({ path, attachment: a }: { path: string; attachment: Attachment }) {
  const { t } = useI18n();
  const [shown, setShown] = React.useState<Shown>("waiting");
  const [open, setOpen] = React.useState(false);
  const spot = React.useRef<HTMLSpanElement>(null);
  const name = a.name || t("Attached image");

  React.useEffect(() => {
    const own = new AbortController();
    let url: string | null = null;
    const load = () =>
      blob(path, { signal: own.signal })
        .then((b) => {
          if (own.signal.aborted) return;
          if (!b) return setShown("file");
          url = URL.createObjectURL(b);
          setShown({ url });
        })
        .catch((err: Error) => {
          if (err.name !== "AbortError") setShown("failed");
        });
    const el = spot.current;
    let seen: IntersectionObserver | null = null;
    if (el && typeof IntersectionObserver !== "undefined") {
      seen = new IntersectionObserver(
        (entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          seen?.disconnect();
          void load();
        },
        { rootMargin: "50%" },
      );
      seen.observe(el);
    } else void load();
    return () => {
      seen?.disconnect();
      own.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);

  if (shown === "file") return <FileButton path={path} attachment={a} />;
  if (shown === "failed") return <span className="text-sm text-muted-foreground">{t("image unavailable")}</span>;
  if (shown === "waiting")
    return (
      <span ref={spot} className="block" role="status" aria-label={t("Loading…")}>
        <Skeleton className="size-24" />
      </span>
    );
  return (
    <>
      <button
        type="button"
        className="block overflow-hidden rounded-md border bg-card outline-none focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50"
        aria-label={t("Open {0}", name)}
        onClick={() => setOpen(true)}
      >
        <img src={shown.url} alt="" className="size-24 object-cover" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle dir="auto">
              <span className="break-words"><LongText>{name}</LongText></span>
            </DialogTitle>
            <DialogDescription className="sr-only">{t("Attached image")}</DialogDescription>
          </DialogHeader>
          <img src={shown.url} alt={name} className="max-h-[70dvh] w-full rounded-md object-contain" />
        </DialogContent>
      </Dialog>
    </>
  );
}
