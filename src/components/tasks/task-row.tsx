"use client";

import { format, formatDistanceToNow } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { getDateLocale } from "@/i18n/date-locale";
import { getTaskBucket, type SnoozePreset } from "@/lib/tasks/time";
import type { AccountMember, Task, TaskPriority, TaskType } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlarmClock,
  Check,
  Clock,
  MessageSquareText,
  MoreHorizontal,
  Pencil,
  Phone,
  RefreshCw,
  Trash2,
  User,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface TaskRowProps {
  task: Task;
  now: Date;
  canEdit: boolean;
  assignee?: AccountMember;
  busy?: boolean;
  onToggleComplete: (task: Task) => void;
  onSnooze: (task: Task, preset: SnoozePreset) => void;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
}

const TYPE_ICONS: Record<TaskType, typeof RefreshCw> = {
  follow_up: RefreshCw,
  message: MessageSquareText,
  call: Phone,
  meeting: Users,
  other: MoreHorizontal,
};

const PRIORITY_STYLES: Record<TaskPriority, string> = {
  high: "border-destructive/30 bg-destructive/10 text-destructive",
  medium: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  low: "border-border bg-muted text-muted-foreground",
};

const SNOOZE_PRESETS: readonly SnoozePreset[] = [
  "1h",
  "3h",
  "tomorrow_9am",
  "next_week",
] as const;

export function TaskRow({
  task,
  now,
  canEdit,
  assignee,
  busy = false,
  onToggleComplete,
  onSnooze,
  onEdit,
  onDelete,
}: TaskRowProps) {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const dateLocale = getDateLocale(locale);

  const bucket = getTaskBucket(task, now);
  const isCompleted = task.status === "completed";
  const isOverdue = bucket === "overdue";
  const isToday = bucket === "today";

  const TypeIcon = TYPE_ICONS[task.task_type];
  const dueDate = new Date(task.due_at);
  const dueValid = !Number.isNaN(dueDate.getTime());
  const exactTimeLabel = dueValid
    ? format(dueDate, "PPp", { locale: dateLocale })
    : task.due_at;
  const relativeLabel = dueValid
    ? formatDistanceToNow(dueDate, { addSuffix: true, locale: dateLocale })
    : "";

  const contactLabel =
    task.contact?.name?.trim() ||
    task.contact?.phone ||
    task.contact?.email ||
    null;

  return (
    <div
      className={cn(
        "group flex items-start gap-3 rounded-xl border bg-card p-3.5 transition-colors sm:items-center sm:p-4",
        isOverdue
          ? "border-destructive/40 bg-destructive/[0.03]"
          : isToday
            ? "border-amber-500/30"
            : "border-border",
        isCompleted && "opacity-75",
      )}
    >
      {/* Completion toggle */}
      <button
        type="button"
        disabled={!canEdit || busy}
        onClick={() => onToggleComplete(task)}
        aria-label={
          isCompleted ? t("actions.reopen") : t("actions.markComplete")
        }
        title={
          !canEdit
            ? t("readOnlyHint")
            : isCompleted
              ? t("actions.reopen")
              : t("actions.markComplete")
        }
        className={cn(
          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors sm:mt-0",
          isCompleted
            ? "border-primary bg-primary text-primary-foreground"
            : "border-muted-foreground/40 bg-background hover:border-primary",
          (!canEdit || busy) && "cursor-not-allowed opacity-50",
        )}
      >
        {isCompleted && <Check className="h-3.5 w-3.5" />}
      </button>

      {/* Content */}
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <p
            className={cn(
              "text-sm font-medium text-foreground",
              isCompleted && "line-through text-muted-foreground",
            )}
          >
            {task.title}
          </p>

          <Badge variant="outline" className="gap-1 text-[11px]">
            <TypeIcon className="h-3 w-3" />
            {t(`types.${task.task_type}`)}
          </Badge>

          <span
            className={cn(
              "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium",
              PRIORITY_STYLES[task.priority],
            )}
          >
            {t(`priorities.${task.priority}`)}
          </span>
        </div>

        {task.description && (
          <p className="line-clamp-2 text-xs text-muted-foreground">
            {task.description}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span
            className={cn(
              "inline-flex items-center gap-1 font-medium",
              isOverdue && "text-destructive",
              isToday && "text-amber-600 dark:text-amber-400",
            )}
          >
            <Clock className="h-3.5 w-3.5" />
            {isOverdue
              ? t("time.overdue", { relative: relativeLabel, exact: exactTimeLabel })
              : isCompleted && task.completed_at
                ? t("time.completedAt", {
                    exact: format(new Date(task.completed_at), "PPp", {
                      locale: dateLocale,
                    }),
                  })
                : t("time.dueAt", {
                    relative: relativeLabel,
                    exact: exactTimeLabel,
                  })}
          </span>

          {contactLabel && (
            <span className="inline-flex items-center gap-1 text-foreground/80">
              <User className="h-3.5 w-3.5 text-muted-foreground" />
              <span>{contactLabel}</span>
              {task.contact?.name && task.contact?.phone && (
                <span className="text-muted-foreground">
                  ({task.contact.phone})
                </span>
              )}
            </span>
          )}

          {assignee && (
            <span className="inline-flex items-center gap-1">
              <Users className="h-3.5 w-3.5" />
              {assignee.full_name || assignee.email}
            </span>
          )}
        </div>
      </div>

      {/* Actions */}
      {canEdit && (
        <div className="flex shrink-0 items-center gap-1">
          {!isCompleted && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={busy}
                    title={t("actions.reschedule")}
                    aria-label={t("actions.reschedule")}
                  />
                }
              >
                <AlarmClock className="h-4 w-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {SNOOZE_PRESETS.map((preset) => (
                  <DropdownMenuItem
                    key={preset}
                    onClick={() => onSnooze(task, preset)}
                  >
                    {t(`snooze.${preset}`)}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => onEdit(task)}>
                  {t("snooze.custom")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={busy}
            onClick={() => onEdit(task)}
            title={t("actions.edit")}
            aria-label={t("actions.edit")}
          >
            <Pencil className="h-4 w-4" />
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={busy}
            onClick={() => onDelete(task)}
            title={t("actions.delete")}
            aria-label={t("actions.delete")}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      )}
    </div>
  );
}
