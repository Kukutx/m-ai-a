import "./app.css";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { I18nProvider, initialLang } from "@m-ai-a/ui/i18n";
import { TooltipProvider } from "@m-ai-a/ui/components/tooltip";
import { applyMenuWidth } from "@m-ai-a/ui/lib/menu-width";
import { applyTheme, askForFonts, savedTheme } from "@m-ai-a/ui/lib/theme";
import { CATALOGS } from "./i18n";
import { lazyFile } from "./lazyFile";
import { ThemeProvider } from "./prefs";
import { router } from "./router";
import { ApiError } from "./session/api";
import { Opening } from "./session/Opening";
import { pagesOf, SessionProvider, useSession } from "./session/session";
import { MENU_KEPT } from "./shell/menu";
import { holdMoves } from "./shell/unsaved";
import { watchVersion } from "./shell/update";
import { SignIn, takeLinkToken } from "./signin/SignIn";
import { SignInAgain } from "./signin/SignInAgain";

/** The tab an operator opens to enter a customer's console (platform/management.tsx): it learns its session from its opener. */
const atSupportEntry = () => /^\/console\/assistenza\/?$/.test(window.location.pathname);
/** Pages that sign in by themselves, whoever is signed in on this browser: that tab, and a set-password link (for one person's account). */
const ownWay = () => atSupportEntry() || takeLinkToken() !== null;
const SupportEntry = lazyFile(() => import("./platform/SupportEntry").then((m) => m.SupportEntry), { whole: true });
const SupportEnded = lazyFile(() => import("./platform/SupportEntry").then((m) => m.SupportEnded), { whole: true });

// Before the first paint: light or dark as the person chose, and the menu as wide as they left it; and its fonts on their way.
applyTheme(savedTheme());
applyMenuWidth(MENU_KEPT);
askForFonts();
watchVersion();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // A refusal is not retried; a network or server error twice.
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      refetchOnWindowFocus: false,
    },
  },
});

function Root() {
  const { state } = useSession();
  const expired = state.status === "signed-in" && state.expired === true;
  // Under the sign-in, the pages stay where they are: Back and every other move do nothing until someone signs in.
  React.useEffect(() => (expired ? holdMoves(router.history) : undefined), [expired]);
  if (state.status === "loading") return <Opening failed={state.failed} />;
  if (state.status === "signed-out") {
    // A tab that was inside a customer's console asks nobody to sign in: it says that is over.
    if (state.support || atSupportEntry())
      return (
        <React.Suspense fallback={null}>
          {state.support ? <SupportEnded /> : <SupportEntry />}
        </React.Suspense>
      );
    return <SignIn ended={state.ended} />;
  }
  return (
    <>
      {/* Drawn afresh for another person, or the same one in another role; for the same one signing in again, it stays as it was. */}
      <RouterProvider key={pagesOf(state.me)} router={router} />
      {expired ? (
        state.me.type === "support" ? (
          <React.Suspense fallback={null}>
            <SupportEnded />
          </React.Suspense>
        ) : (
          <SignInAgain />
        )
      ) : null}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <I18nProvider initial={initialLang()} catalogs={CATALOGS}>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <SessionProvider ownWay={ownWay}>
              <Root />
            </SessionProvider>
          </TooltipProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </I18nProvider>
  </React.StrictMode>,
);
