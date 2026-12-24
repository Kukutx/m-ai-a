/** A page that has not moved yet (design §9.1): it says so; opening the classic console is the person's own step. */
import { Link } from "@tanstack/react-router";
import { Button } from "@m-ai-a/ui/components/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ExternalLink, SearchX, ShieldCheck } from "lucide-react";
import { useSupport } from "../links";
import type { Page } from "../shell/nav";
import { PageHeading } from "../shell/PageHeading";

/** The same page in the classic console, in a new tab. */
export function ClassicConsoleLink({ pageId }: { pageId: string }) {
  const { t } = useI18n();
  // The provider's support access does not open the classic console.
  if (useSupport()) return null;
  return (
    <Button variant="outline" asChild>
      <a href={`/admin/#/${pageId}`} target="_blank" rel="noopener">
        {t("Open the classic console")}
        <ExternalLink aria-hidden="true" />
      </a>
    </Button>
  );
}

export function ClassicPage({ page }: { page: Page }) {
  const { t } = useI18n();
  return (
    <>
      <PageHeading title={t(page.title)} />
      <Empty variant="outline">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <page.icon aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{t("This page is still in the classic console")}</EmptyTitle>
          <EmptyDescription>{t("It moves to the new console in one of the next versions. Until then, open it in the classic console.")}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <ClassicConsoleLink pageId={page.id} />
        </EmptyContent>
      </Empty>
    </>
  );
}

/** A page the provider's support access does not open: why, and the way on; asking again would never help. */
export function ClosedToSupportPage({ page }: { page: Page }) {
  const { t } = useI18n();
  return (
    <>
      <PageHeading title={t(page.title)} />
      <Empty variant="outline">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ShieldCheck aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{t("Your support access does not include this page")}</EmptyTitle>
          <EmptyDescription>
            {page.noSupport
              ? t("Only the customer's own people open it.")
              : t("It is still in the classic console, which support access does not open.")}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button asChild>
            <Link to="/">{t("Go to the start")}</Link>
          </Button>
        </EmptyContent>
      </Empty>
    </>
  );
}

export function NotFoundPage() {
  const { t } = useI18n();
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{t("Page not found")}</EmptyTitle>
        <EmptyDescription>{t("The address is wrong, or your role cannot open this page.")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild>
          <Link to="/">{t("Go to the start")}</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
