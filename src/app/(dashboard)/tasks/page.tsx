"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import {
  computeSnoozeDate,
  computeTaskCounts,
  getTaskBucket,
  sortTasksForTab,
  type SnoozePreset,
  type TaskTabFilter,
} from "@/lib/tasks/time";
import { TASK_PRIORITIES, TASK_TYPES } from "@/lib/tasks/validation";
import type {
  AccountMember,
  Task,
  TaskPriority,
  TaskType,
} from "@/types";
import { GatedButton } from "@/components/ui/gated-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import {
  AlertTriangle,
  Calendar,
  CalendarClock,
  CheckCircle2,
  CheckSquare,
  Loader2,
  Plus,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export default function TasksPage() {
  const t = useTranslations("Tasks");
  const tGate = useTranslations("GatedButton");
  const { accountId, user } = useAuth();
  const canEdit = useCan("send-messages");

  const [tasks, setTasks] = useState<Task[]>([]);
  const [members, setMembers] = useState<AccountMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  // Filters & view state
  const [activeTab, setActiveTab] = useState<TaskTabFilter>("all_open");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | TaskType>("all");
  const [priorityFilter, setPriorityFilter] = useState<"all" | TaskPriority>(
    "all",
  );
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");

  // Form & delete dialogs
  const [formOpen, setFormOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busyTaskIds, setBusyTaskIds] = useState<Set<string>>(new Set());

  const loadTasks = useCallback(async () => {
    if (!accountId) return;
    try {
      const res = await fetch("/api/tasks", { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as {
        tasks?: Task[];
        error?: string;
      } | null;
      if (!res.ok) {
        setError(json?.error ?? t("loadFailed"));
        return;
      }
      setTasks(json?.tasks ?? []);
      setError(null);
    } catch {
      setError(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [accountId, t]);

  const loadMembers = useCallback(async () => {
    if (!accountId) return;
    try {
      const res = await fetch("/api/account/members", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json().catch(() => null)) as {
        members?: AccountMember[];
      } | null;
      if (json?.members) setMembers(json.members);
    } catch {
      // Non-critical — tasks still work without hydrated teammate names.
    }
  }, [accountId]);

  useEffect(() => {
    if (!accountId) return;
    void loadTasks();
    void loadMembers();
  }, [accountId, loadTasks, loadMembers]);

  // Keep relative times and overdue buckets fresh while the page stays open.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Realtime updates across tabs / teammates.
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

  const memberMap = useMemo(() => {
    const map = new Map<string, AccountMember>();
    for (const m of members) map.set(m.user_id, m);
    return map;
  }, [members]);

  const counts = useMemo(() => computeTaskCounts(tasks, now), [tasks, now]);

  const filteredTasks = useMemo(() => {
    const term = search.trim().toLowerCase();

    const matching = tasks.filter((task) => {
      const bucket = getTaskBucket(task, now);
      if (activeTab === "all_open") {
        if (bucket === "completed") return false;
      } else if (bucket !== activeTab) {
        return false;
      }

      if (typeFilter !== "all" && task.task_type !== typeFilter) return false;
      if (priorityFilter !== "all" && task.priority !== priorityFilter) {
        return false;
      }

      if (assigneeFilter === "mine") {
        if (!user?.id || task.assigned_to !== user.id) return false;
      } else if (assigneeFilter === "unassigned") {
        if (task.assigned_to !== null) return false;
      } else if (assigneeFilter !== "all") {
        if (task.assigned_to !== assigneeFilter) return false;
      }

      if (term) {
        const haystack = [
          task.title,
          task.description ?? "",
          task.contact?.name ?? "",
          task.contact?.phone ?? "",
          task.contact?.email ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(term)) return false;
      }

      return true;
    });

    return sortTasksForTab(matching, activeTab);
  }, [
    tasks,
    now,
    activeTab,
    typeFilter,
    priorityFilter,
    assigneeFilter,
    user?.id,
    search,
  ]);

  const setTaskBusy = useCallback((id: string, busy: boolean) => {
    setBusyTaskIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const handleSaved = useCallback((saved: Task) => {
    setTasks((prev) => {
      const idx = prev.findIndex((item) => item.id === saved.id);
      if (idx === -1) return [saved, ...prev];
      const next = [...prev];
      next[idx] = saved;
      return next;
    });
  }, []);

  const handleToggleComplete = useCallback(
    async (task: Task) => {
      const nextStatus = task.status === "completed" ? "pending" : "completed";
      setTaskBusy(task.id, true);
      try {
        const res = await fetch(`/api/tasks/${task.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        });
        const json = (await res.json().catch(() => null)) as {
          task?: Task;
          error?: string;
        } | null;
        if (!res.ok || !json?.task) {
          toast.error(json?.error ?? t("actions.updateFailed"));
          return;
        }
        handleSaved(json.task);
        toast.success(
          nextStatus === "completed"
            ? t("actions.completedToast")
            : t("actions.reopenedToast"),
        );
      } catch {
        toast.error(t("actions.updateFailed"));
      } finally {
        setTaskBusy(task.id, false);
      }
    },
    [handleSaved, setTaskBusy, t],
  );

  const handleSnooze = useCallback(
    async (task: Task, preset: SnoozePreset) => {
      const nextDue = computeSnoozeDate(preset, new Date()).toISOString();
      setTaskBusy(task.id, true);
      try {
        const res = await fetch(`/api/tasks/${task.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ due_at: nextDue }),
        });
        const json = (await res.json().catch(() => null)) as {
          task?: Task;
          error?: string;
        } | null;
        if (!res.ok || !json?.task) {
          toast.error(json?.error ?? t("actions.updateFailed"));
          return;
        }
        handleSaved(json.task);
        toast.success(t("actions.rescheduledToast"));
      } catch {
        toast.error(t("actions.updateFailed"));
      } finally {
        setTaskBusy(task.id, false);
      }
    },
    [handleSaved, setTaskBusy, t],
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
      setTasks((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      toast.success(t("actions.deletedToast"));
      setDeleteTarget(null);
    } catch {
      toast.error(t("actions.deleteFailed"));
    } finally {
      setDeleting(false);
    }
  }, [deleteTarget, t]);

  function openCreate() {
    setEditingTask(null);
    setFormOpen(true);
  }

  function openEdit(task: Task) {
    setEditingTask(task);
    setFormOpen(true);
  }

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            {t("page.title")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("page.subtitle")}</p>
        </div>

        <GatedButton
          canAct={canEdit}
          gateReason={tGate("reasons.createTasks")}
          onClick={openCreate}
        >
          <Plus className="h-4 w-4" />
          {t("page.newTask")}
        </GatedButton>
      </div>

      {/* Time-bucket summary cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => setActiveTab("overdue")}
          className="text-left"
        >
          <Card
            size="sm"
            className={cn(
              "transition-colors hover:bg-muted/40",
              activeTab === "overdue" && "ring-2 ring-destructive/60",
            )}
          >
            <CardContent className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  {t("summary.overdue")}
                </p>
                <p
                  className={cn(
                    "mt-1 text-2xl font-semibold",
                    counts.overdue > 0 ? "text-destructive" : "text-foreground",
                  )}
                >
                  {counts.overdue}
                </p>
              </div>
              <AlertTriangle
                className={cn(
                  "h-5 w-5",
                  counts.overdue > 0
                    ? "text-destructive"
                    : "text-muted-foreground",
                )}
              />
            </CardContent>
          </Card>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("today")}
          className="text-left"
        >
          <Card
            size="sm"
            className={cn(
              "transition-colors hover:bg-muted/40",
              activeTab === "today" && "ring-2 ring-amber-500/60",
            )}
          >
            <CardContent className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  {t("summary.today")}
                </p>
                <p className="mt-1 text-2xl font-semibold text-foreground">
                  {counts.today}
                </p>
              </div>
              <CalendarClock className="h-5 w-5 text-amber-500" />
            </CardContent>
          </Card>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("upcoming")}
          className="text-left"
        >
          <Card
            size="sm"
            className={cn(
              "transition-colors hover:bg-muted/40",
              activeTab === "upcoming" && "ring-2 ring-primary/60",
            )}
          >
            <CardContent className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  {t("summary.upcoming")}
                </p>
                <p className="mt-1 text-2xl font-semibold text-foreground">
                  {counts.upcoming}
                </p>
              </div>
              <Calendar className="h-5 w-5 text-primary" />
            </CardContent>
          </Card>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("completed")}
          className="text-left"
        >
          <Card
            size="sm"
            className={cn(
              "transition-colors hover:bg-muted/40",
              activeTab === "completed" && "ring-2 ring-emerald-500/60",
            )}
          >
            <CardContent className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  {t("summary.completed")}
                </p>
                <p className="mt-1 text-2xl font-semibold text-foreground">
                  {counts.completed}
                </p>
              </div>
              <CheckCircle2 className="h-5 w-5 text-emerald-500" />
            </CardContent>
          </Card>
        </button>
      </div>

      {/* Tabs + filters */}
      <div className="flex flex-col gap-3">
        <Tabs
          value={activeTab}
          onValueChange={(val) => {
            if (val) setActiveTab(val as TaskTabFilter);
          }}
        >
          <TabsList className="w-full justify-start overflow-x-auto sm:w-fit">
            <TabsTrigger value="all_open">
              {t("tabs.allOpen", { count: counts.allOpen })}
            </TabsTrigger>
            <TabsTrigger value="overdue">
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

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative flex-1 sm:min-w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("filters.searchPlaceholder")}
              className="pl-8"
            />
          </div>

          <Select
            value={typeFilter}
            onValueChange={(val) => {
              if (val) setTypeFilter(val as "all" | TaskType);
            }}
          >
            <SelectTrigger className="w-full sm:w-40">
              <SelectValue>
                {typeFilter === "all"
                  ? t("filters.allTypes")
                  : t(`types.${typeFilter}`)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("filters.allTypes")}</SelectItem>
              {TASK_TYPES.map((type) => (
                <SelectItem key={type} value={type}>
                  {t(`types.${type}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={priorityFilter}
            onValueChange={(val) => {
              if (val) setPriorityFilter(val as "all" | TaskPriority);
            }}
          >
            <SelectTrigger className="w-full sm:w-36">
              <SelectValue>
                {priorityFilter === "all"
                  ? t("filters.allPriorities")
                  : t(`priorities.${priorityFilter}`)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("filters.allPriorities")}</SelectItem>
              {TASK_PRIORITIES.map((p) => (
                <SelectItem key={p} value={p}>
                  {t(`priorities.${p}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={assigneeFilter}
            onValueChange={(val) => {
              if (val) setAssigneeFilter(val);
            }}
          >
            <SelectTrigger className="w-full sm:w-44">
              <SelectValue>
                {assigneeFilter === "all"
                  ? t("filters.everyone")
                  : assigneeFilter === "mine"
                    ? t("filters.assignedToMe")
                    : assigneeFilter === "unassigned"
                      ? t("form.unassigned")
                      : (memberMap.get(assigneeFilter)?.full_name ??
                        t("filters.everyone"))}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("filters.everyone")}</SelectItem>
              <SelectItem value="mine">{t("filters.assignedToMe")}</SelectItem>
              <SelectItem value="unassigned">{t("form.unassigned")}</SelectItem>
              {members.map((member) => (
                <SelectItem key={member.user_id} value={member.user_id}>
                  {member.full_name || member.email || member.user_id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Task list */}
      {loading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : error ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border py-14 text-center">
          <p className="text-sm text-destructive">{error}</p>
          <Button variant="outline" size="sm" onClick={() => void loadTasks()}>
            {t("page.retry")}
          </Button>
        </div>
      ) : filteredTasks.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border py-14 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <CheckSquare className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">
              {tasks.length === 0 ? t("empty.noTasks") : t("empty.noMatches")}
            </p>
            <p className="text-xs text-muted-foreground">
              {tasks.length === 0
                ? t("empty.noTasksHint")
                : t("empty.noMatchesHint")}
            </p>
          </div>
          {tasks.length === 0 && canEdit && (
            <Button size="sm" onClick={openCreate}>
              <Plus className="h-4 w-4" />
              {t("page.newTask")}
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredTasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              now={now}
              canEdit={canEdit}
              assignee={
                task.assigned_to ? memberMap.get(task.assigned_to) : undefined
              }
              busy={busyTaskIds.has(task.id)}
              onToggleComplete={handleToggleComplete}
              onSnooze={handleSnooze}
              onEdit={openEdit}
              onDelete={setDeleteTarget}
            />
          ))}
        </div>
      )}

      {/* Create / Edit dialog */}
      <TaskFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        task={editingTask}
        members={members}
        onSaved={handleSaved}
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
