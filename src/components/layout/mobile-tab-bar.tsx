"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { MoreHorizontal, UsersRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import { useDueTasksCount } from "@/hooks/use-due-tasks-count";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  bottomNavItems,
  isNavItemActive,
  navItems,
  ROLE_CHIP,
} from "@/components/layout/nav-items";

const PRIMARY_TAB_COUNT = 4;
const primaryTabs = navItems.slice(0, PRIMARY_TAB_COUNT);
const moreTabs = [...navItems.slice(PRIMARY_TAB_COUNT), ...bottomNavItems];

export function MobileTabBar() {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profile, profileLoading, account, accountRole } = useAuth();
  const totalUnread = useTotalUnread();
  const unreadNotifications = useUnreadNotifications();
  const dueTasksCount = useDueTasksCount();
  const [openForPath, setOpenForPath] = useState<string | null>(null);
  const moreOpen = openForPath === pathname;

  const showAccountStrip =
    !profileLoading &&
    !!account?.name &&
    account.name !== profile?.full_name;

  const isMoreRouteActive = moreTabs.some((item) =>
    isNavItemActive(pathname, item.href),
  );

  return (
    <>
      <nav
        aria-label={t("primaryNav")}
        className="flex h-16 shrink-0 items-center justify-around border-t border-border bg-card px-1 pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {primaryTabs.map((item) => {
          const isActive = isNavItemActive(pathname, item.href);
          const showUnreadDot =
            item.href === "/inbox" && totalUnread > 0 && !isActive;
          const showNotificationBadge =
            item.href === "/notifications" && unreadNotifications > 0;
          const showTasksBadge =
            item.href === "/tasks" && dueTasksCount > 0;

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "flex min-w-0 flex-1 flex-col items-center justify-center gap-1 py-1.5 text-[11px] font-medium transition-colors",
                isActive
                  ? "text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "relative flex h-7 w-12 items-center justify-center rounded-full transition-colors",
                  isActive && "bg-primary/10",
                )}
              >
                <item.icon className="h-4 w-4" />
                {showUnreadDot && (
                  <span
                    aria-label={t("unreadConversations", {
                      count: totalUnread,
                    })}
                    className="absolute top-1 right-2.5 flex h-2 w-2"
                  >
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
                  </span>
                )}
                {showNotificationBadge && (
                  <span
                    aria-label={t("unreadNotifications", {
                      count: unreadNotifications,
                    })}
                    className="absolute -top-0.5 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold text-primary-foreground"
                  >
                    {unreadNotifications > 9 ? "9+" : unreadNotifications}
                  </span>
                )}
                {showTasksBadge && (
                  <span
                    aria-label={t("dueTasks", {
                      count: dueTasksCount,
                    })}
                    className="absolute -top-0.5 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500/20 px-1 text-[9px] font-semibold text-amber-500"
                  >
                    {dueTasksCount > 9 ? "9+" : dueTasksCount}
                  </span>
                )}
              </span>
              <span className="max-w-full truncate px-0.5">
                {t(item.labelKey as string)}
              </span>
            </Link>
          );
        })}

        <button
          type="button"
          onClick={() => setOpenForPath(pathname)}
          aria-expanded={moreOpen}
          aria-haspopup="dialog"
          className={cn(
            "flex min-w-0 flex-1 flex-col items-center justify-center gap-1 py-1.5 text-[11px] font-medium transition-colors",
            isMoreRouteActive || moreOpen
              ? "text-primary"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <span
            className={cn(
              "flex h-7 w-12 items-center justify-center rounded-full transition-colors",
              (isMoreRouteActive || moreOpen) && "bg-primary/10",
            )}
          >
            <MoreHorizontal className="h-4 w-4" />
          </span>
          <span className="max-w-full truncate px-0.5">{t("more")}</span>
        </button>
      </nav>

      <Sheet
        open={moreOpen}
        onOpenChange={(open) => setOpenForPath(open ? pathname : null)}
      >
        <SheetContent
          side="bottom"
          className="rounded-t-2xl border-border bg-card px-4 pb-6 pt-2 lg:hidden"
        >
          <SheetHeader className="px-0 pb-2 pt-2">
            <SheetTitle className="text-sm font-semibold">
              {t("more")}
            </SheetTitle>
          </SheetHeader>

          {showAccountStrip && account?.name ? (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <UsersRound className="size-3.5 shrink-0" />
              <span className="truncate" title={account.name}>
                {account.name}
              </span>
              {accountRole
                ? (() => {
                    const meta = ROLE_CHIP[accountRole];
                    const Icon = meta.icon;
                    return (
                      <span
                        className={`ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider ${meta.className}`}
                      >
                        <Icon className="size-3" />
                        {t(meta.labelKey as string)}
                      </span>
                    );
                  })()
                : null}
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            {moreTabs.map((item) => {
              const isActive = isNavItemActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpenForPath(null)}
                  className={cn(
                    "flex min-h-11 items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors",
                    isActive
                      ? "border-primary/30 bg-primary/10 text-primary"
                      : "border-border bg-background/50 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <item.icon className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">
                    {t(item.labelKey as string)}
                  </span>
                  {item.href === "/notifications" && unreadNotifications > 0 && (
                    <span
                      aria-label={t("unreadNotifications", {
                        count: unreadNotifications,
                      })}
                      className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground"
                    >
                      {unreadNotifications > 9 ? "9+" : unreadNotifications}
                    </span>
                  )}
                  {item.href === "/tasks" && dueTasksCount > 0 && (
                    <span
                      aria-label={t("dueTasks", { count: dueTasksCount })}
                      className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/20 px-1 text-[10px] font-semibold text-amber-500"
                    >
                      {dueTasksCount > 9 ? "9+" : dueTasksCount}
                    </span>
                  )}
                  {item.beta && (
                    <span
                      aria-label={t("beta")}
                      className="shrink-0 rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-amber-300"
                    >
                      {t("beta")}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
