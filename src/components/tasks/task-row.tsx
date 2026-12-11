"use client";

import { format, formatDistanceToNow } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { getDateLocale } from "@/i18n/date-locale";
import { getTaskBucket } from "@/lib/tasks/time";
import type { Task } from "@/types";
import { Button } from "@/components/ui/button";
import { Check, Clock, Pencil, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface TaskRowProps {
  task: Task;
  now: Date;
  canEdit: boolean;
  busy?: boolean;
  highlighted?: boolean;
  onToggleComplete: (task: Task) => void;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
}

export function TaskRow({
  task,
  now,
  canEdit,
  busy = false,
  highlighted = false,
  onToggleComplete,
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

  const dueDate = new Date(task.due_at);
  const dueValid = !Number.isNaN(dueDate.getTime());
  const exactTimeLabel = dueValid
    ? format(dueDate, "PPp", { locale: dateLocale })
    : task.due_at;
  const relativeLabel = dueValid
    ? formatDistanceToNow(dueDate, { addSuffix: true, locale: dateLocale })
    : "";

  return (
    <div
      id={`task-${task.id}`}
      className={cn(
        "flex items-center gap-3 rounded-xl border bg-card px-4 py-3 transition-colors",
        isOverdue
          ? "border-destructive/40 bg-destructive/[0.03]"
          : isToday
            ? "border-amber-500/30"
            : "border-border",
        highlighted && "ring-2 ring-primary/60",
        isCompleted && "opacity-70",
      )}
    >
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
          "flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors",
          isCompleted
            ? "border-primary bg-primary text-primary-foreground"
            : "border-muted-foreground/40 bg-background hover:border-primary",
          (!canEdit || busy) && "cursor-not-allowed opacity-50",
        )}
      >
        {isCompleted && <Check className="h-3.5 w-3.5" />}
      </button>

      <div className="min-w-0 flex-1">
        <p
          className={cn(
            "text-sm font-medium text-foreground",
            isCompleted && "line-through text-muted-foreground",
          )}
        >
          {task.title}
        </p>

        {task.description && (
          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
            {task.description}
          </p>
        )}

        <p
          className={cn(
            "mt-1 inline-flex items-center gap-1 text-xs",
            isOverdue
              ? "font-medium text-destructive"
              : isToday
                ? "font-medium text-amber-600 dark:text-amber-400"
                : "text-muted-foreground",
          )}
        >
          <Clock className="h-3 w-3" />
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
        </p>
      </div>

      {canEdit && (
        <div className="flex shrink-0 items-center gap-1">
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
