/** The pages in the side menu, for both of the new console's shells (AppShell and the provider's PlatformLayout). */
import * as React from "react";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@m-ai-a/ui/components/sidebar";
import { useI18n } from "@m-ai-a/ui/i18n";
import type { LucideIcon } from "lucide-react";

interface MenuPage {
  id: string;
  /** English title, translated here. */
  title: string;
  icon: LucideIcon;
}
interface LinkProps {
  "aria-current": "page" | undefined;
  onClick: () => void;
  children: React.ReactNode;
}

/** Brings the page open now into sight in a menu that scrolls, clear of its shade. The page beside it does not move. */
function showCurrent(menu: HTMLElement | null) {
  const el = menu?.querySelector('[aria-current="page"]');
  const box = menu?.closest('[data-sidebar="sidebar"]');
  if (!el || !box) return;
  const at = el.getBoundingClientRect();
  const within = box.getBoundingClientRect();
  const shade = 24;
  if (at.top < within.top) box.scrollTop += at.top - within.top - shade;
  else if (at.bottom > within.bottom - shade) box.scrollTop += at.bottom - within.bottom + shade;
}

/** The pages by group, each group's list named by its title. `link` draws a page's link with the props it is given. */
export function MenuPages<P extends MenuPage>({
  groups,
  current,
  link,
}: {
  groups: readonly { label: string | null; pages: readonly P[] }[];
  current: string | null;
  link: (page: P, props: LinkProps) => React.ReactElement;
}) {
  const { t } = useI18n();
  const { setOpenMobile } = useSidebar();
  const id = React.useId();
  const menu = React.useRef<HTMLElement>(null);
  React.useEffect(() => showCurrent(menu.current), [current]);
  return (
    <nav ref={menu} aria-label={t("Pages")}>
      {groups.map(({ label, pages }, i) =>
        pages.length ? (
          <SidebarGroup key={label ?? "home"}>
            {label ? <SidebarGroupLabel id={`${id}-${i}`}>{t(label)}</SidebarGroupLabel> : null}
            <SidebarGroupContent>
              <SidebarMenu aria-labelledby={label ? `${id}-${i}` : undefined}>
                {pages.map((p) => (
                  <SidebarMenuItem key={p.id}>
                    <SidebarMenuButton asChild isActive={current === p.id}>
                      {link(p, {
                        "aria-current": current === p.id ? "page" : undefined,
                        onClick: () => setOpenMobile(false),
                        children: (
                          <>
                            <p.icon aria-hidden="true" />
                            <span>{t(p.title)}</span>
                          </>
                        ),
                      })}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ) : null,
      )}
    </nav>
  );
}
