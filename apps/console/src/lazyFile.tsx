/**
 * A part of the console in a file of its own, downloaded when it is first opened. A server that is busy, or a
 * connection that drops, may refuse the file once: it is asked for again by itself after a moment. If it does not come
 * then either, its place says so with a button that loads the console again, never a blank screen: after an upgrade the
 * old files are gone, and only a new load finds the new ones. The console never reloads by itself: what is typed in it
 * would be lost.
 */
import * as React from "react";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle } from "lucide-react";

/** How long after a refused download the second one starts. */
const AGAIN_MS = 1000;

/** `load`, once more after a moment when it fails. A browser from before autumn 2026 may remember the refusal and not ask again. */
export async function twice<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch {
    await new Promise((r) => setTimeout(r, AGAIN_MS));
    return load();
  }
}

/** That a file did not come, and the way on. */
export function NotLoaded() {
  const { t } = useI18n();
  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertTitle>{t("This page could not be loaded")}</AlertTitle>
      <AlertDescription>
        <p>{t("The connection may have dropped, or a newer version of the console was installed meanwhile. Reload the page to try again.")}</p>
        <Button variant="outline" size="sm" className="mt-2" onClick={() => window.location.reload()}>
          {t("Reload the page")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/**
 * A page that broke while it was drawn (router.tsx): what happened in the person's language and the way on, in place of
 * the page, never the fault's own words, which go to the browser's console.
 */
export function PageBroke({ error }: { error: unknown }) {
  const { t } = useI18n();
  React.useEffect(() => console.error("a page of the console could not be drawn", error), [error]);
  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertTitle>{t("This page stopped working")}</AlertTitle>
      <AlertDescription>
        <p>{t("Reload the page; if it keeps happening, tell whoever runs the server.")}</p>
        <Button variant="outline" size="sm" className="mt-2" onClick={() => window.location.reload()}>
          {t("Reload the page")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/**
 * The component `load` gives, as one to draw under a Suspense or as a route's (the router waits for `preload` before it
 * leaves the page shown). `whole`: it is the whole screen, not a part inside the console's frame.
 */
export function lazyFile<P extends object>(load: () => Promise<React.ComponentType<P>>, { whole = false }: { whole?: boolean } = {}) {
  let found: React.ComponentType<P> | null = null;
  let coming: Promise<void> | undefined;
  const preload = () =>
    (coming ??= twice(load).then(
      (component) => {
        found = component;
      },
      (err: unknown) => {
        console.error("a file of the console could not be loaded", err);
      },
    ));
  /** Opened again later, a file that did not come is asked for again. */
  function Missing() {
    React.useEffect(
      () => () => {
        coming = undefined;
      },
      [],
    );
    return whole ? (
      <main className="mx-auto flex min-h-svh max-w-prose flex-col justify-center p-6">
        <NotLoaded />
      </main>
    ) : (
      <NotLoaded />
    );
  }
  function File(props: P) {
    // A file that is there is drawn at once: React waits a moment also for a promise already settled, and what is on the
    // screen would be hidden meanwhile, the console's frame included.
    if (!found) React.use(preload());
    return found ? React.createElement(found, props) : <Missing />;
  }
  return Object.assign(File, { preload });
}
