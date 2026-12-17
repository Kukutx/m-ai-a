/**
 * A built page, its code downloaded the first time it is opened (pages/registry.ts). While it comes, the place stays
 * empty, and shows that it is loading only when that takes a while. If it cannot come (the connection dropped, or a
 * newer console was installed and the old files are gone), the page says so under its title, with a way to reload.
 * Once a page is on screen, the other pages the person may open are downloaded in the background, so moving between
 * them is as quick as when every page came with the console.
 */
import * as React from "react";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle } from "lucide-react";
import { useSessionIfAny } from "../session/session";
import { TechnicalDetails } from "../shell/ErrorNotice";
import { GROUPS, currentPageId, type Page } from "../shell/nav";
import { PageHeading } from "../shell/PageHeading";
import { PageLoadError, loadPage, loadedPage, prefetchPage } from "./registry";

/** How long a page may take to come before its place shows that it is loading. */
const QUIET_MS = 300;
/** How long after the first page is on screen the others start downloading. */
const PREFETCH_MS = 1000;

// The page the console opens on starts downloading at once, beside the sign-in.
if (typeof window !== "undefined") prefetchPage(currentPageId(window.location.pathname));

export function PageLoader({ page }: { page: Page }) {
  return (
    <LoadBoundary key={page.id} page={page}>
      <React.Suspense fallback={<Loading />}>
        <Loaded id={page.id} />
        <PrefetchOthers />
      </React.Suspense>
    </LoadBoundary>
  );
}

function Loaded({ id }: { id: string }) {
  const Component = loadedPage(id) ?? React.use(loadPage(id));
  return <Component />;
}

function Loading() {
  const { t } = useI18n();
  const [slow, setSlow] = React.useState(false);
  React.useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), QUIET_MS);
    return () => window.clearTimeout(timer);
  }, []);
  if (!slow) return null;
  return (
    <div className="flex flex-col gap-3" role="status" aria-label={t("Loading")}>
      <Skeleton className="h-8 w-48" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-16 w-full" />
      ))}
    </div>
  );
}

let prefetched = false;

/** After the first page is on screen: the other built pages this person may open, once per visit. */
function PrefetchOthers() {
  const session = useSessionIfAny();
  React.useEffect(() => {
    if (prefetched || !session) return;
    prefetched = true;
    const ids = GROUPS.flatMap((g) => g.pages)
      .filter((p) => p.built && session.can(p.perm))
      .map((p) => p.id);
    window.setTimeout(() => ids.forEach(prefetchPage), PREFETCH_MS);
  }, [session]);
  return null;
}

/** Only a page that could not be downloaded is shown here; anything a page itself throws goes on, as before. */
class LoadBoundary extends React.Component<{ page: Page; children: React.ReactNode }, { error: unknown; caught: boolean }> {
  override state = { error: null as unknown, caught: false };

  static getDerivedStateFromError(error: unknown) {
    return { error, caught: true };
  }

  override render() {
    if (!this.state.caught) return this.props.children;
    if (!(this.state.error instanceof PageLoadError)) throw this.state.error;
    return <LoadFailed page={this.props.page} error={this.state.error} />;
  }
}

function LoadFailed({ page, error }: { page: Page; error: PageLoadError }) {
  const { t } = useI18n();
  return (
    <>
      <PageHeading title={t(page.title)} />
      <Alert variant="destructive">
        <AlertCircle />
        <AlertTitle>{t("This page could not be loaded")}</AlertTitle>
        <AlertDescription>
          <p>{t("The connection may have dropped, or a newer version of the console was installed meanwhile. Reload the page to try again.")}</p>
          <TechnicalDetails text={error.cause instanceof Error ? error.cause.message : null} />
          <Button variant="outline" size="sm" className="mt-2" onClick={() => window.location.reload()}>
            {t("Reload the page")}
          </Button>
        </AlertDescription>
      </Alert>
    </>
  );
}
