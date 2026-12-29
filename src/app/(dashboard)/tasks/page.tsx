"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { useBrowserNotifyPref } from "@/hooks/use-browser-notifications";
import {
  BROWSER_NOTIFY_CHANGE_EVENT,
  getNotificationPermission,
  writeBrowserNotifyPref,
  type BrowserNotifyPermission,
} from "@/lib/notifications/browser-notify";
import { ensureWebPushSubscribed } from "@/lib/notifications/push-client";
import {
  buildTaskChatHref,
  computeQuickDueDate,
  computeSnoozeDate,
  computeTaskCounts,
  fromLocalDateTimeInputs,
  getTaskBucket,
  sortTasksForTab,
  toLocalDateTimeInputs,
  type QuickDuePreset,
  type TaskTabFilter,
} from "@/lib/tasks/time";
import {
  buildCacheKey,
  readLocalCache,
  writeLocalCache,
} from "@/lib/cache/local-cache";
import { FollowUpSuggestions } from "@/components/tasks/follow-up-suggestions";
import { FollowUpTypeSelector } from "@/components/tasks/follow-up-type-selector";
import type { Task } from "@/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TaskFormDialog } from "@/components/tasks/task-form-dialog";
import { TaskRow } from "@/components/tasks/task-row";
import { ScheduleMessageDialog } from "@/components/inbox/schedule-message-dialog";
import {
  scheduleFollowUpAtDueTime,
  scheduleTextMessage,
  type ConversationSessionTarget,
} from "@/lib/whatsapp/schedule-client";
import { Bell, BellRing, CheckSquare, Loader2, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

const QUICK_PRESETS: readonly QuickDuePreset[] = [
  "30m",
  "1h",
  "3h",
  "tomorrow_9am",
] as const;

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

export default function TasksPage() {
  const t = useTranslations("Tasks");
  const tScheduled = useTranslations("Inbox.scheduled");
  const tInboxPage = useTranslations("Inbox.page");
  const router = useRouter();
  const { accountId } = useAuth();
  const canEdit = useCan("send-messages");
  const notifyEnabled = useBrowserNotifyPref();
  const notifyPermission = useSyncExternalStore(
    subscribePermission,
    getNotificationPermission,
    serverPermission,
  );
  const [enablingPush, setEnablingPush] = useState(false);
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);

  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [activeTab, setActiveTab] = useState<TaskTabFilter>("all_open");
  const [search, setSearch] = useState("");

  // Inline quick-add form state
  const quickTitleRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [followUpType, setFollowUpType] = useState("");
  const [dueDate, setDueDate] = useState(
    () => toLocalDateTimeInputs(computeQuickDueDate("1h")).date,
  );
  const [dueTime, setDueTime] = useState(
    () => toLocalDateTimeInputs(computeQuickDueDate("1h")).time,
  );
  const [selectedPreset, setSelectedPreset] = useState<QuickDuePreset | null>("1h");
  const [creating, setCreating] = useState(false);

  // Edit, schedule & delete dialogs
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [schedulingState, setSchedulingState] = useState<{
    task: Task;
    target: ConversationSessionTarget;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busyTaskIds, setBusyTaskIds] = useState<Set<string>>(new Set());
  const hydratedTasksCacheRef = useRef(false);

  const loadTasks = useCallback(async () => {
    if (!accountId) return;
    const cacheKey = buildCacheKey(accountId, "tasks");
    if (!hydratedTasksCacheRef.current) {
      hydratedTasksCacheRef.current = true;
      const cached = readLocalCache<Task[]>(cacheKey);
      if (cached) {
        setTasks(cached);
        setLoading(false);
      }
    }
    try {
      const res = await fetch("/api/tasks", { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as {
        tasks?: Task[];
        error?: string;
      } | null;
      if (!res.ok) {
        setError((prev) => (prev ? prev : json?.error ?? t("loadFailed")));
        return;
      }
      const nextTasks = json?.tasks ?? [];
      setTasks(nextTasks);
      writeLocalCache(cacheKey, nextTasks);
      setError(null);
    } catch {
      setError((prev) => (prev ? prev : t("loadFailed")));
    } finally {
      setLoading(false);
    }
  }, [accountId, t]);

  useEffect(() => {
    if (!accountId) return;
    void loadTasks();
  }, [accountId, loadTasks]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 10_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!accountId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`tasks-page:${accountId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "tasks",
          filter: `account_id=eq.${accountId}`,
        },
        () => {
          void loadTasks();
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [accountId, loadTasks]);

  useEffect(() => {
    const taskId = new URLSearchParams(window.location.search).get("task");
    if (!taskId) return;
    setHighlightedTaskId(taskId);
    const match = tasks.find((item) => item.id === taskId);
    if (match) {
      setActiveTab(match.status === "completed" ? "completed" : "all_open");
      window.requestAnimationFrame(() => {
        document
          .getElementById(`task-${taskId}`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
  }, [tasks]);

  async function enablePushNotifications() {
    if (notifyPermission === "denied") return;
    setEnablingPush(true);
    try {
      const result =
        notifyPermission === "granted"
          ? "granted"
          : await Notification.requestPermission();
      writeBrowserNotifyPref(result === "granted");
      if (result === "granted") {
        const subRes = await ensureWebPushSubscribed();
        toast.success(
          subRes.subscribed ? t("push.enabledToast") : t("push.tabOnlyToast"),
        );
      } else if (result === "denied") {
        toast.error(t("push.deniedToast"));
      }
    } finally {
      setEnablingPush(false);
    }
  }

  const counts = useMemo(() => computeTaskCounts(tasks, now), [tasks, now]);

  const visibleTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = tasks.filter((task) => {
      const bucket = getTaskBucket(task, now);
      if (activeTab === "all_open") {
        if (bucket === "completed") return false;
      } else if (bucket !== activeTab) {
        return false;
      }
      if (!q) return true;
      return (
        task.title.toLowerCase().includes(q) ||
        (task.description?.toLowerCase().includes(q) ?? false) ||
        (task.contact?.name?.toLowerCase().includes(q) ?? false) ||
        (task.contact?.phone?.toLowerCase().includes(q) ?? false)
      );
    });
    return sortTasksForTab(filtered, activeTab);
  }, [tasks, activeTab, now, search]);

  const setTaskBusy = useCallback((id: string, busy: boolean) => {
    setBusyTaskIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const handleSaved = useCallback(
    (saved: Task) => {
      setTasks((prev) => {
        const idx = prev.findIndex((item) => item.id === saved.id);
        const next =
          idx === -1
            ? [saved, ...prev]
            : prev.map((item, i) => (i === idx ? saved : item));
        if (accountId) {
          writeLocalCache(buildCacheKey(accountId, "tasks"), next);
        }
        return next;
      });
    },
    [accountId],
  );

  function applyQuickPreset(preset: QuickDuePreset) {
    const local = toLocalDateTimeInputs(computeQuickDueDate(preset));
    setDueDate(local.date);
    setDueTime(local.time);
    setSelectedPreset(preset);
  }

  async function handleQuickAdd(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      toast.error(t("form.titleRequired"));
      return;
    }

    const dueAtIso = fromLocalDateTimeInputs(dueDate, dueTime);
    if (!dueAtIso) {
      toast.error(t("form.dueAtRequired"));
      return;
    }

    setCreating(true);
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: trimmed,
          description: followUpType.trim() || null,
          task_type: "follow_up",
          due_at: dueAtIso,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        task?: Task;
        error?: string;
      } | null;

      if (!res.ok || !json?.task) {
        toast.error(json?.error ?? t("form.saveFailed"));
        return;
      }

      handleSaved(json.task);
      setTitle("");
      setFollowUpType("");
      const nextDefault = toLocalDateTimeInputs(computeQuickDueDate("1h"));
      setDueDate(nextDefault.date);
      setDueTime(nextDefault.time);
      setSelectedPreset("1h");
      setActiveTab("all_open");
      toast.success(t("form.created"));
    } catch {
      toast.error(t("form.saveFailed"));
    } finally {
      setCreating(false);
    }
  }

  const patchTask = useCallback(
    async (
      taskId: string,
      payload: Record<string, unknown>,
      successToast: string,
    ): Promise<boolean> => {
      setTaskBusy(taskId, true);
      try {
        const res = await fetch(`/api/tasks/${taskId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = (await res.json().catch(() => null)) as {
          task?: Task;
          error?: string;
        } | null;
        if (!res.ok || !json?.task) {
          toast.error(json?.error ?? t("actions.updateFailed"));
          return false;
        }
        handleSaved(json.task);
        toast.success(successToast);
        return true;
      } catch {
        toast.error(t("actions.updateFailed"));
        return false;
      } finally {
        setTaskBusy(taskId, false);
      }
    },
    [handleSaved, setTaskBusy, t],
  );

  const handleToggleComplete = useCallback(
    async (task: Task) => {
      const nextStatus = task.status === "completed" ? "pending" : "completed";
      await patchTask(
        task.id,
        { status: nextStatus },
        nextStatus === "completed"
          ? t("actions.completedToast")
          : t("actions.reopenedToast"),
      );
    },
    [patchTask, t],
  );

  const handleCompleteAndOpenChat = useCallback(
    async (task: Task) => {
      const chatHref = buildTaskChatHref(task);
      if (!chatHref) return;
      if (task.status === "completed") {
        router.push(chatHref);
        return;
      }
      const updated = await patchTask(
        task.id,
        { status: "completed" },
        t("actions.completedToast"),
      );
      if (updated) {
        router.push(chatHref);
      }
    },
    [patchTask, router, t],
  );

  const handleSnooze1h = useCallback(
    async (task: Task) => {
      const nextDue = computeSnoozeDate("1h").toISOString();
      await patchTask(task.id, { due_at: nextDue }, t("actions.rescheduledToast"));
    },
    [patchTask, t],
  );

  const handleOpenScheduleMessage = useCallback(
    async (task: Task) => {
      if (!task.contact_id) return;
      setTaskBusy(task.id, true);
      try {
        const res = await scheduleFollowUpAtDueTime({
          supabase: createClient(),
          task,
          contactId: task.contact_id,
        });
        if (res.status === "no_conversation") {
          toast.error(tInboxPage("noConversationForContact"));
          return;
        }
        if (res.status === "error") {
          toast.error(tScheduled("scheduleFailed", { reason: res.reason }));
          return;
        }
        if (res.status === "needs_future_time") {
          setSchedulingState({ task, target: res.target });
          return;
        }
        toast.success(tScheduled("scheduledToast"));
      } finally {
        setTaskBusy(task.id, false);
      }
    },
    [setTaskBusy, tInboxPage, tScheduled],
  );

  const handleConfirmScheduleMessage = useCallback(
    async (scheduledAtIso: string) => {
      if (!schedulingState) return false;
      const result = await scheduleTextMessage({
        conversationId: schedulingState.target.conversationId,
        text: schedulingState.task.title,
        scheduledAtIso,
      });
      if (!result.ok) {
        toast.error(tScheduled("scheduleFailed", { reason: result.reason }));
        return false;
      }
      toast.success(tScheduled("scheduledToast"));
      return true;
    },
    [schedulingState, tScheduled],
  );

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/tasks/${deleteTarget.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        toast.error(json?.error ?? t("actions.deleteFailed"));
        return;
      }
      setTasks((prev) => {
        const next = prev.filter((item) => item.id !== deleteTarget.id);
        if (accountId) {
          writeLocalCache(buildCacheKey(accountId, "tasks"), next);
        }
        return next;
      });
      toast.success(t("actions.deletedToast"));
      setDeleteTarget(null);
    } catch {
      toast.error(t("actions.deleteFailed"));
    } finally {
      setDeleting(false);
    }
  }, [accountId, deleteTarget, t]);

  const pushSupported = notifyPermission !== "unsupported";
  const pushActive = notifyEnabled && notifyPermission === "granted";

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            {t("page.title")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("page.subtitle")}</p>
        </div>

        {pushSupported && pushActive && (
          <Link
            href="/settings?tab=profile"
            className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/15"
          >
            <BellRing className="h-3.5 w-3.5" />
            {t("push.activeBadge")}
          </Link>
        )}
      </div>

      {pushSupported && !pushActive && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-4 py-2.5">
          <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
            <Bell className="h-4 w-4 shrink-0 text-primary" />
            <span>
              {notifyPermission === "denied"
                ? t("push.deniedHint")
                : t("push.promptHint")}
            </span>
          </div>
          {notifyPermission !== "denied" && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={enablingPush}
              onClick={() => void enablePushNotifications()}
            >
              {enablingPush ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Bell className="h-3.5 w-3.5" />
              )}
              {t("push.enableButton")}
            </Button>
          )}
        </div>
      )}

      {/* Quick-add form */}
      {canEdit && (
        <form
          onSubmit={handleQuickAdd}
          className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs"
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              ref={quickTitleRef}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("form.titlePlaceholder")}
              maxLength={200}
              className="flex-1"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => {
                  setDueDate(e.target.value);
                  setSelectedPreset(null);
                }}
                aria-label={t("form.dateLabel")}
                className="w-auto"
                required
              />
              <Input
                type="time"
                value={dueTime}
                onChange={(e) => {
                  setDueTime(e.target.value);
                  setSelectedPreset(null);
                }}
                aria-label={t("form.timeLabel")}
                className="w-auto"
                required
              />
              <Button type="submit" disabled={creating} className="shrink-0">
                {creating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                {t("quickAdd.addButton")}
              </Button>
            </div>
          </div>

          <FollowUpSuggestions
            value={title}
            onSelect={(suggestion) => {
              setTitle(suggestion);
              quickTitleRef.current?.focus();
            }}
          />

          <div className="flex flex-col gap-2 pt-0.5 sm:flex-row sm:items-center sm:justify-between">
            <FollowUpTypeSelector
              value={followUpType}
              onChange={setFollowUpType}
              showLabel={false}
              className="sm:flex-1"
            />

            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {QUICK_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyQuickPreset(preset)}
                  className={cn(
                    "rounded-md border px-2 py-0.5 text-xs font-medium transition-colors",
                    selectedPreset === preset
                      ? "border-primary/40 bg-primary/15 text-primary"
                      : "border-border bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {t(`form.quickDue.${preset}`)}
                </button>
              ))}
            </div>
          </div>
        </form>
      )}

      {/* Tabs + search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          value={activeTab}
          onValueChange={(val) => {
            if (
              val === "all_open" ||
              val === "overdue" ||
              val === "today" ||
              val === "upcoming" ||
              val === "completed"
            ) {
              setActiveTab(val);
            }
          }}
        >
          <TabsList className="flex-wrap">
            <TabsTrigger value="all_open">
              {t("tabs.allOpen", { count: counts.allOpen })}
            </TabsTrigger>
            <TabsTrigger
              value="overdue"
              className={
                counts.overdue > 0 ? "text-destructive data-[active]:text-destructive" : ""
              }
            >
              {t("tabs.overdue", { count: counts.overdue })}
            </TabsTrigger>
            <TabsTrigger value="today">
              {t("tabs.today", { count: counts.today })}
            </TabsTrigger>
            <TabsTrigger value="upcoming">
              {t("tabs.upcoming", { count: counts.upcoming })}
            </TabsTrigger>
            <TabsTrigger value="completed">
              {t("tabs.completed", { count: counts.completed })}
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {tasks.length > 0 && (
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("filters.searchPlaceholder")}
              className="h-8 pl-8 text-xs"
            />
          </div>
        )}
      </div>

      {/* Task list */}
      {loading ? (
        <div className="flex items-center justify-center py-12 text-muted-foreground">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : error ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border py-12 text-center">
          <p className="text-sm text-destructive">{error}</p>
          <Button variant="outline" size="sm" onClick={() => void loadTasks()}>
            {t("page.retry")}
          </Button>
        </div>
      ) : visibleTasks.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border py-12 text-center">
          <CheckSquare className="h-6 w-6 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">
            {search.trim()
              ? t("empty.noMatches")
              : activeTab === "completed"
                ? t("empty.noDone")
                : t("empty.noTasks")}
          </p>
          <p className="text-xs text-muted-foreground">
            {search.trim()
              ? t("empty.noMatchesHint")
              : activeTab === "completed"
                ? t("empty.noDoneHint")
                : t("empty.noTasksHint")}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleTasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              now={now}
              canEdit={canEdit}
              busy={busyTaskIds.has(task.id)}
              highlighted={highlightedTaskId === task.id}
              onToggleComplete={handleToggleComplete}
              onCompleteAndOpenChat={handleCompleteAndOpenChat}
              onSnooze1h={handleSnooze1h}
              onScheduleMessage={handleOpenScheduleMessage}
              onEdit={setEditingTask}
              onDelete={setDeleteTarget}
            />
          ))}
        </div>
      )}

      {/* Edit dialog */}
      <TaskFormDialog
        open={!!editingTask}
        onOpenChange={(open) => {
          if (!open) setEditingTask(null);
        }}
        task={editingTask}
        onSaved={handleSaved}
      />

      {/* Schedule follow-up message dialog */}
      <ScheduleMessageDialog
        open={!!schedulingState}
        onOpenChange={(open) => {
          if (!open) setSchedulingState(null);
        }}
        previewText={schedulingState?.task.title ?? ""}
        initialScheduledAt={schedulingState?.task.due_at ?? null}
        sessionExpiresAt={schedulingState?.target.sessionExpiresAt ?? null}
        onConfirm={handleConfirmScheduleMessage}
      />

      {/* Delete confirmation */}
      <Dialog
        open={!!deleteTarget}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !deleting) setDeleteTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("deleteDialog.title")}</DialogTitle>
            <DialogDescription>
              {t("deleteDialog.description", {
                title: deleteTarget?.title ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
            >
              {t("form.cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void confirmDelete()}
            >
              {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("actions.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
