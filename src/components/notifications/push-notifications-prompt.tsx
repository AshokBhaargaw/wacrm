"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { BellRing, Loader2, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useBrowserNotifyPref } from "@/hooks/use-browser-notifications";
import {
  BROWSER_NOTIFY_CHANGE_EVENT,
  getNotificationPermission,
  writeBrowserNotifyPref,
  type BrowserNotifyPermission,
} from "@/lib/notifications/browser-notify";
import { ensureWebPushSubscribed } from "@/lib/notifications/push-client";

const TAB_DISMISS_KEY = "wacrm:push-prompt-dismissed";
const STANDALONE_DISMISS_KEY = "wacrm:push-prompt-standalone-dismissed";

function subscribePermission(onChange: () => void): () => void {
  window.addEventListener("focus", onChange);
  document.addEventListener("visibilitychange", onChange);
  window.addEventListener(BROWSER_NOTIFY_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("focus", onChange);
    document.removeEventListener("visibilitychange", onChange);
    window.removeEventListener(BROWSER_NOTIFY_CHANGE_EVENT, onChange);
  };
}

const serverPermission = (): BrowserNotifyPermission => "unsupported";

function isStandaloneDisplayMode(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function readDismissed(standalone: boolean): boolean {
  if (typeof window === "undefined") return true;
  try {
    const key = standalone ? STANDALONE_DISMISS_KEY : TAB_DISMISS_KEY;
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeDismissed(standalone: boolean): void {
  if (typeof window === "undefined") return;
  try {
    const key = standalone ? STANDALONE_DISMISS_KEY : TAB_DISMISS_KEY;
    window.localStorage.setItem(key, "1");
  } catch {
    // Ignore storage errors (e.g. private browsing).
  }
}

/**
 * First-open / post-install prompt inviting signed-in users to enable
 * push & desktop notifications for new messages and due task reminders.
 */
export function PushNotificationsPrompt() {
  const t = useTranslations("PushPrompt");
  const enabled = useBrowserNotifyPref();
  const permission = useSyncExternalStore(
    subscribePermission,
    getNotificationPermission,
    serverPermission,
  );

  const [ready, setReady] = useState(false);
  const [standalone, setStandalone] = useState(false);
  const [dismissed, setDismissed] = useState(true);
  const [enabling, setEnabling] = useState(false);

  useEffect(() => {
    const inStandalone = isStandaloneDisplayMode();
    setStandalone(inStandalone);
    setDismissed(readDismissed(inStandalone));
    setReady(true);

    // When the user installs the PWA, surface the push prompt even if they
    // previously dismissed it in a regular browser tab.
    const onAppInstalled = () => {
      setStandalone(true);
      try {
        window.localStorage.removeItem(STANDALONE_DISMISS_KEY);
      } catch {
        // Ignore storage errors
      }
      setDismissed(false);
    };

    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  if (!ready || dismissed) return null;
  if (permission === "unsupported" || permission === "denied") return null;
  if (enabled && permission === "granted") return null;

  const handleEnable = async () => {
    setEnabling(true);
    try {
      const result =
        permission === "granted"
          ? "granted"
          : await Notification.requestPermission();
      writeBrowserNotifyPref(result === "granted");
      if (result === "granted") {
        const subRes = await ensureWebPushSubscribed();
        writeDismissed(standalone);
        setDismissed(true);
        toast.success(
          subRes.subscribed ? t("enabledPushToast") : t("enabledTabToast"),
        );
      } else if (result === "denied") {
        toast.error(t("deniedToast"));
        setDismissed(true);
      }
    } finally {
      setEnabling(false);
    }
  };

  const handleDismiss = () => {
    writeDismissed(standalone);
    setDismissed(true);
  };

  return (
    <div
      role="region"
      aria-label={t("title")}
      className="fixed inset-x-3 top-16 z-40 flex items-start gap-3 rounded-xl border border-border bg-card/95 p-3.5 shadow-lg backdrop-blur-md sm:inset-x-auto sm:right-5 sm:w-96"
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
        <BellRing className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="text-sm font-semibold text-foreground">{t("title")}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("description")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={enabling}
            onClick={() => void handleEnable()}
          >
            {enabling && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t("enable")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={enabling}
            onClick={handleDismiss}
          >
            {t("notNow")}
          </Button>
        </div>
      </div>
      <button
        type="button"
        onClick={handleDismiss}
        aria-label={t("dismiss")}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
