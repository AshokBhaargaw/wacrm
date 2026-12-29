"use client";

import Link from "next/link";
import { format, formatDistance } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { getDateLocale } from "@/i18n/date-locale";
import { buildTaskChatHref, getTaskBucket } from "@/lib/tasks/time";
import { isKnownFollowUpType } from "@/lib/tasks/suggestions";
import type { Task, TaskType } from "@/types";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  AlarmClockPlus,
  Bell,
  BellRing,
  Calendar,
  CalendarClock,
  Check,
  CheckCheck,
  CheckSquare,
  Clock,
  MessageSquare,
  Pencil,
  Phone,
  Repeat,
  Trash2,
  User,
} from "lucide-react";
import { cn } from "@/lib/utils";

const TASK_TYPE_ICON: Record<TaskType, typeof Clock> = {
  follow_up: Repeat,
  message: MessageSquare,
  call: Phone,
  meeting: Calendar,
  other: CheckSquare,
};

interface TaskRowProps {
  task: Task;
  now: Date;
  canEdit: boolean;
  busy?: boolean;
  highlighted?: boolean;
  onToggleComplete: (task: Task) => void;
  onCompleteAndOpenChat?: (task: Task) => void;
  onSnooze1h?: (task: Task) => void;
  onScheduleMessage?: (task: Task) => void;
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
  onCompleteAndOpenChat,
  onSnooze1h,
  onScheduleMessage,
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
    ? formatDistance(dueDate, now, { addSuffix: true, locale: dateLocale })
    : "";

  const TypeIcon = TASK_TYPE_ICON[task.task_type] ?? CheckSquare;
  const trimmedDesc = task.description?.trim() ?? "";
  const descriptionIsType =
    task.task_type === "follow_up" &&
    Boolean(trimmedDesc) &&
    (isKnownFollowUpType(trimmedDesc) ||
      (trimmedDesc.length <= 60 && !trimmedDesc.includes("\n")));
  const typeBadgeLabel = descriptionIsType
    ? trimmedDesc
    : t(`types.${task.task_type}`);
  const contactLabel =
    task.contact?.name?.trim() || task.contact?.phone?.trim() || null;
  const contactChatHref = buildTaskChatHref(task);

  const statusBadgeClass = isCompleted
    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
    : isOverdue
      ? "border-destructive/35 bg-destructive/10 text-destructive"
      : isToday
        ? "border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400"
        : "border-border bg-muted/60 text-muted-foreground";

  const statusLabel = isCompleted
    ? t("summary.completed")
    : isOverdue
      ? t("summary.overdue")
      : isToday
        ? t("summary.today")
        : t("summary.upcoming");

  const rowDetails = (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <p
          className={cn(
            "text-sm font-medium leading-snug text-foreground",
            isCompleted && "line-through text-muted-foreground",
          )}
        >
          {task.title}
        </p>

        <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
          <TypeIcon className="h-3 w-3" />
          {typeBadgeLabel}
        </span>

        {task.priority === "high" && !isCompleted && (
          <span className="inline-flex items-center rounded-md border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[11px] font-medium text-rose-500 dark:text-rose-400">
            {t("priorities.high")}
          </span>
        )}
      </div>

      {task.description && !descriptionIsType && (
        <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
          {task.description}
        </p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs">
        <span
          className={cn(
            "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium",
            statusBadgeClass,
          )}
        >
          {statusLabel}
        </span>

        <span
          className={cn(
            "inline-flex items-center gap-1.5",
            isOverdue
              ? "font-medium text-destructive"
              : isToday
                ? "font-medium text-amber-600 dark:text-amber-400"
                : "text-muted-foreground",
          )}
        >
          <Clock className="h-3.5 w-3.5 shrink-0" />
          <span>
            {isCompleted && task.completed_at
              ? t("time.completedAt", {
                  exact: format(new Date(task.completed_at), "PPp", {
                    locale: dateLocale,
                  }),
                })
              : `${exactTimeLabel}${relativeLabel ? ` · ${relativeLabel}` : ""}`}
          </span>
        </span>

        {!isCompleted && (
          <span
            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"
            title={
              task.due_notified_at
                ? t("push.notifiedHint")
                : t("push.scheduledHint")
            }
          >
            {task.due_notified_at ? (
              <BellRing className="h-3 w-3 text-primary" />
            ) : (
              <Bell className="h-3 w-3" />
            )}
          </span>
        )}

        {contactLabel && (
          <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/30 px-1.5 py-0.5 text-[11px] text-muted-foreground">
            <User className="h-3 w-3 shrink-0" />
            <span className="max-w-[180px] truncate">{contactLabel}</span>
          </span>
        )}
      </div>
    </>
  );

  return (
    <div
      id={`task-${task.id}`}
      className={cn(
        "group flex items-start gap-3.5 rounded-xl border bg-card p-3.5 sm:px-4 transition-all hover:border-border/80",
        isOverdue
          ? "border-destructive/35 bg-destructive/[0.03]"
          : isToday
            ? "border-amber-500/30 bg-amber-500/[0.02]"
            : "border-border",
        highlighted && "ring-2 ring-primary/60",
        isCompleted && "opacity-75",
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
          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          isCompleted
            ? "border-emerald-500 bg-emerald-500 text-white"
            : isOverdue
              ? "border-destructive/60 bg-background hover:border-destructive"
              : "border-muted-foreground/40 bg-background hover:border-primary",
          (!canEdit || busy) && "cursor-not-allowed opacity-50",
        )}
      >
        {isCompleted && <Check className="h-3 w-3 stroke-[3]" />}
      </button>

      <div className="min-w-0 flex-1">{rowDetails}</div>

      {(canEdit || (isCompleted && contactChatHref)) && (
        <div className="flex shrink-0 flex-col items-end gap-2">
          {canEdit && (
            <div className="flex items-center gap-1">
              {!isCompleted && task.contact_id && onScheduleMessage && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={busy}
                  onClick={() => onScheduleMessage(task)}
                  title={t("actions.scheduleMessage")}
                  aria-label={t("actions.scheduleMessage")}
                  className="text-muted-foreground hover:text-primary focus-visible:ring-2"
                >
                  <CalendarClock className="h-4 w-4" />
                </Button>
              )}

              {!isCompleted && onSnooze1h && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={busy}
                  onClick={() => onSnooze1h(task)}
                  title={t("snooze.1h")}
                  aria-label={t("snooze.1h")}
                  className="text-muted-foreground hover:text-foreground focus-visible:ring-2"
                >
                  <AlarmClockPlus className="h-4 w-4" />
                </Button>
              )}

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={busy}
                onClick={() => onEdit(task)}
                title={t("actions.edit")}
                aria-label={t("actions.edit")}
                className="text-muted-foreground hover:text-foreground focus-visible:ring-2"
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
                className="text-muted-foreground hover:text-destructive focus-visible:ring-2"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          )}

          {contactChatHref && !isCompleted && canEdit && onCompleteAndOpenChat && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={busy}
              onClick={() => onCompleteAndOpenChat(task)}
              title={
                contactLabel
                  ? t("actions.openChatWithMessage", { name: contactLabel })
                  : t("actions.completeAndOpenChat")
              }
              className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/20 hover:text-primary"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              <span>{t("actions.completeAndOpenChat")}</span>
            </Button>
          )}

          {contactChatHref && isCompleted && (
            <Link
              href={contactChatHref}
              title={
                contactLabel
                  ? t("actions.openChatWithMessage", { name: contactLabel })
                  : t("actions.openChat")
              }
              className={cn(
                buttonVariants({ variant: "outline", size: "xs" }),
                "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span>{t("actions.openChat")}</span>
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
