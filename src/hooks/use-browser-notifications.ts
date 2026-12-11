"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import type { Message, Notification as AppNotification } from "@/types";
import {
  DEFAULT_NOTIFICATION_LABELS,
  buildNotificationContent,
  conversationHref,
  getNotificationPermission,
  pickContactDisplayName,
  readBrowserNotifyPref,
  shouldNotifyForMessage,
  subscribeBrowserNotifyPref,
  viewedConversationFromLocation,
  type NotificationLabels,
} from "@/lib/notifications/browser-notify";
import {
  getExistingPushSubscription,
  subscribeDeviceToWebPush,
} from "@/lib/notifications/push-client";

const serverSnapshot = () => false;
const MAX_TIMER_SLICE_MS = 60 * 60 * 1000;

/**
 * The device-scoped "browser notifications" opt-in, kept in sync with
 * localStorage across this tab (settings toggle) and other tabs.
 */
export function useBrowserNotifyPref(): boolean {
  return useSyncExternalStore(
    subscribeBrowserNotifyPref,
    readBrowserNotifyPref,
    serverSnapshot,
  );
}

/**
 * Desktop & Web Push notifications for:
 *  1. New inbound customer messages (Realtime `messages` INSERTs)
 *  2. Due tasks at their scheduled `due_at` time (exact client timer
 *     triggering `/api/tasks/notifications/process`, plus Realtime
 *     `notifications` fallback when Web Push isn't subscribed on this device)
 *
 * Mount ONCE per signed-in dashboard tab via <BrowserNotificationsListener />.
 */
export function useBrowserNotifications(): void {
  const enabled = useBrowserNotifyPref();
  const router = useRouter();
  const { user, accountId } = useAuth();
  const t = useTranslations("Settings.browserNotifications.labels");
  const tNotif = useTranslations("Notifications");

  const labelsRef = useRef<NotificationLabels>(DEFAULT_NOTIFICATION_LABELS);
  const taskDueTitleRef = useRef((title: string) => `Task due: ${title}`);
  useEffect(() => {
    labelsRef.current = {
      fallbackTitle: t("fallbackTitle"),
      image: t("image"),
      audio: t("audio"),
      video: t("video"),
      document: t("document"),
      location: t("location"),
      template: t("template"),
    };
    taskDueTitleRef.current = (title: string) =>
      tNotif("taskDueTitle", { title });
  });

  const seenRef = useRef<Map<string, number>>(new Map());
  const [nextTaskDueAt, setNextTaskDueAt] = useState<string | null>(null);
  const [timerSliceTick, setTimerSliceTick] = useState(0);

  // Keep the next pending un-notified task's `due_at` tracked so open tabs
  // fire `/api/tasks/notifications/process` right on the due second (works
  // even on serverless deployments without a background setInterval poller).
  useEffect(() => {
    if (!user?.id || !accountId) return;
    const supabase = createClient();
    let cancelled = false;

    const loadNextDueTask = async () => {
      const { data, error } = await supabase
        .from("tasks")
        .select("due_at")
        .eq("account_id", accountId)
        .eq("status", "pending")
        .is("due_notified_at", null)
        .or(
          `assigned_to.eq.${user.id},and(assigned_to.is.null,created_by.eq.${user.id})`,
        )
        .order("due_at", { ascending: true })
        .limit(1)
        .maybeSingle();

      if (cancelled || error) return;
      setNextTaskDueAt((data?.due_at as string | undefined) ?? null);
    };

    void loadNextDueTask();

    const channel = supabase
      .channel(`task-due-scheduler:${accountId}:${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "tasks",
          filter: `account_id=eq.${accountId}`,
        },
        () => {
          void loadNextDueTask();
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [accountId, user?.id]);

  // Schedule a timeout for `nextTaskDueAt` (capped at 1h slices).
  useEffect(() => {
    if (!nextTaskDueAt || !user?.id || !accountId) return;
    const targetMs = Date.parse(nextTaskDueAt);
    if (Number.isNaN(targetMs)) return;

    let cancelled = false;
    const rawDelay = Math.max(0, targetMs - Date.now());
    const waitMs = Math.min(rawDelay, MAX_TIMER_SLICE_MS);

    const timer = window.setTimeout(async () => {
      if (cancelled) return;
      if (rawDelay > MAX_TIMER_SLICE_MS) {
        setTimerSliceTick((n) => n + 1);
        return;
      }
      await fetch("/api/tasks/notifications/process", { method: "POST" }).catch(
        () => {},
      );
    }, waitMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [nextTaskDueAt, timerSliceTick, accountId, user?.id]);

  // Sync Web Push subscription when notifications are enabled and granted.
  useEffect(() => {
    if (!enabled || !user?.id) return;
    if (getNotificationPermission() !== "granted") return;
    void subscribeDeviceToWebPush();
  }, [enabled, user?.id]);

  // Desktop notification listeners for inbound customer messages & task_due alerts.
  useEffect(() => {
    if (!enabled || !user?.id) return;
    if (getNotificationPermission() === "unsupported") return;

    const supabase = createClient();
    let cancelled = false;

    const notifyMessage = async (msg: Message) => {
      const { data } = await supabase
        .from("conversations")
        .select("contact:contacts(name, wa_username, phone)")
        .eq("id", msg.conversation_id)
        .maybeSingle();
      if (cancelled) return;

      const contact = (
        data as {
          contact?: {
            name?: string | null;
            wa_username?: string | null;
            phone?: string | null;
          } | null;
        } | null
      )?.contact;
      const { title, body } = buildNotificationContent(
        msg,
        pickContactDisplayName(contact),
        labelsRef.current,
      );

      try {
        const notification = new Notification(title, {
          body,
          tag: msg.conversation_id,
          icon: "/icon",
        });
        notification.onclick = () => {
          window.focus();
          router.push(conversationHref(msg.conversation_id));
          notification.close();
        };
      } catch (err) {
        console.error("[useBrowserNotifications] failed to show:", err);
      }
    };

    const notifyDueTaskFallback = async (notif: AppNotification) => {
      // When this browser already has an active Web Push subscription, the
      // service worker's `push` handler displays the OS notification so we
      // don't double-fire. If Web Push isn't active on this device, show the
      // Notification directly while the tab is open.
      const existingPushSub = await getExistingPushSubscription();
      if (cancelled || existingPushSub) return;

      const key = `task:${notif.task_id ?? notif.id}`;
      if (seenRef.current.has(key)) return;
      seenRef.current.set(key, Date.now());

      const rawTitle = notif.title.startsWith("Task due: ")
        ? notif.title.slice("Task due: ".length)
        : notif.title;
      const title = taskDueTitleRef.current(rawTitle);
      const href = notif.task_id
        ? `/tasks?task=${encodeURIComponent(notif.task_id)}`
        : "/tasks";

      try {
        const desktopNotif = new Notification(title, {
          body: notif.body ?? "",
          tag: notif.task_id ? `task-due:${notif.task_id}` : notif.id,
          icon: "/icon",
        });
        desktopNotif.onclick = () => {
          window.focus();
          router.push(href);
          desktopNotif.close();
        };
      } catch (err) {
        console.error("[useBrowserNotifications] task notification failed:", err);
      }
    };

    const msgChannel = supabase
      .channel("browser-notifications")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          if (getNotificationPermission() !== "granted") return;
          const msg = payload.new as Message;
          const shouldNotify = shouldNotifyForMessage(msg, {
            documentVisible: document.visibilityState === "visible",
            viewingConversationId: viewedConversationFromLocation(
              window.location.pathname,
              window.location.search,
            ),
            seen: seenRef.current,
          });
          if (!shouldNotify) return;
          void notifyMessage(msg);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          if (getNotificationPermission() !== "granted") return;
          const notif = payload.new as AppNotification;
          if (notif.type !== "task_due") return;
          void notifyDueTaskFallback(notif);
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(msgChannel);
    };
  }, [enabled, router, user?.id]);
}
