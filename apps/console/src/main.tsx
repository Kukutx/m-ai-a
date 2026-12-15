import "./app.css";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { I18nProvider, initialLang } from "@m-ai-a/ui/i18n";
import { TooltipProvider } from "@m-ai-a/ui/components/tooltip";
import { applyTheme, savedTheme } from "@m-ai-a/ui/lib/theme";
import { startTouchReach } from "@m-ai-a/ui/lib/touch-reach";
import { CATALOGS } from "./i18n";
import { ThemeProvider } from "./prefs";
import { router } from "./router";
import { ApiError } from "./session/api";
import { SessionProvider, useSession } from "./session/session";
import { SignIn } from "./signin/SignIn";

// Before the first paint: light or dark as the person chose.
applyTheme(savedTheme());
// On a touch screen, controls also answer a finger in the room around them (the kit's touch-target).
startTouchReach();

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
  if (state.status !== "signed-in") return <SignIn ended={state.ended} />;
  return <RouterProvider router={router} />;
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <I18nProvider initial={initialLang()} catalogs={CATALOGS}>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <SessionProvider>
              <Root />
            </SessionProvider>
          </TooltipProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </I18nProvider>
  </React.StrictMode>,
);
