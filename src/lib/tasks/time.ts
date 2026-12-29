import type { Task, TaskPriority } from "@/types";

export type TaskBucket = "overdue" | "today" | "upcoming" | "completed";
export type TaskTabFilter = "all_open" | TaskBucket;

export type QuickDuePreset =
  | "30m"
  | "1h"
  | "3h"
  | "tomorrow_9am"
  | "in_3_days";

export type SnoozePreset = "1h" | "3h" | "tomorrow_9am" | "next_week";

export interface TaskCounts {
  allOpen: number;
  overdue: number;
  today: number;
  upcoming: number;
  completed: number;
  /** Overdue + due today — useful for sidebar/header reminders. */
  attention: number;
}

const PRIORITY_RANK: Record<TaskPriority, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Categorize a task relative to `now` based on its status and `due_at`.
 */
export function getTaskBucket(
  task: Pick<Task, "status" | "due_at">,
  now: Date = new Date(),
): TaskBucket {
  if (task.status === "completed") return "completed";
  const dueMs = Date.parse(task.due_at);
  if (Number.isNaN(dueMs)) return "upcoming";
  if (dueMs < now.getTime()) return "overdue";
  if (isSameLocalDay(new Date(dueMs), now)) return "today";
  return "upcoming";
}

export function computeTaskCounts(
  tasks: readonly Pick<Task, "status" | "due_at">[],
  now: Date = new Date(),
): TaskCounts {
  const counts: TaskCounts = {
    allOpen: 0,
    overdue: 0,
    today: 0,
    upcoming: 0,
    completed: 0,
    attention: 0,
  };

  for (const task of tasks) {
    const bucket = getTaskBucket(task, now);
    counts[bucket] += 1;
    if (bucket !== "completed") {
      counts.allOpen += 1;
    }
  }
  counts.attention = counts.overdue + counts.today;
  return counts;
}

/**
 * Compute a target Date for quick-pick due presets in the task form.
 */
export function computeQuickDueDate(
  preset: QuickDuePreset,
  now: Date = new Date(),
): Date {
  const base = new Date(now.getTime());
  base.setSeconds(0, 0);

  switch (preset) {
    case "30m":
      return new Date(base.getTime() + 30 * 60_000);
    case "1h":
      return new Date(base.getTime() + 60 * 60_000);
    case "3h":
      return new Date(base.getTime() + 3 * 60 * 60_000);
    case "tomorrow_9am": {
      const next = new Date(base);
      next.setDate(next.getDate() + 1);
      next.setHours(9, 0, 0, 0);
      return next;
    }
    case "in_3_days": {
      const next = new Date(base);
      next.setDate(next.getDate() + 3);
      next.setHours(9, 0, 0, 0);
      return next;
    }
  }
}

/**
 * Compute a new Date when snoozing/rescheduling an existing task.
 */
export function computeSnoozeDate(
  preset: SnoozePreset,
  now: Date = new Date(),
): Date {
  const base = new Date(now.getTime());
  base.setSeconds(0, 0);

  switch (preset) {
    case "1h":
      return new Date(base.getTime() + 60 * 60_000);
    case "3h":
      return new Date(base.getTime() + 3 * 60 * 60_000);
    case "tomorrow_9am": {
      const next = new Date(base);
      next.setDate(next.getDate() + 1);
      next.setHours(9, 0, 0, 0);
      return next;
    }
    case "next_week": {
      const next = new Date(base);
      next.setDate(next.getDate() + 7);
      next.setHours(9, 0, 0, 0);
      return next;
    }
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Split a Date or ISO timestamp into local `YYYY-MM-DD` and `HH:mm` strings
 * suitable for HTML date and time inputs.
 */
export function toLocalDateTimeInputs(value: Date | string): {
  date: string;
  time: string;
} {
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) {
    return { date: "", time: "" };
  }
  return {
    date: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
    time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
  };
}

/**
 * Combine local `YYYY-MM-DD` and `HH:mm` input values into an ISO timestamp.
 */
export function fromLocalDateTimeInputs(
  date: string,
  time: string,
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (!/^\d{2}:\d{2}$/.test(time)) return null;

  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const local = new Date(y, m - 1, d, hh, mm, 0, 0);

  if (
    Number.isNaN(local.getTime()) ||
    local.getFullYear() !== y ||
    local.getMonth() !== m - 1 ||
    local.getDate() !== d ||
    local.getHours() !== hh ||
    local.getMinutes() !== mm
  ) {
    return null;
  }
  return local.toISOString();
}

/**
 * Sort tasks deterministically:
 * - Completed view: most recently completed first.
 * - Open views: earliest `due_at` first, then higher priority.
 */
export function sortTasksForTab<
  T extends Pick<Task, "status" | "due_at" | "priority" | "completed_at" | "updated_at">,
>(tasks: readonly T[], tab: TaskTabFilter): T[] {
  const copy = [...tasks];
  if (tab === "completed") {
    return copy.sort((a, b) => {
      const aTime = Date.parse(a.completed_at ?? a.updated_at);
      const bTime = Date.parse(b.completed_at ?? b.updated_at);
      return (Number.isNaN(bTime) ? 0 : bTime) - (Number.isNaN(aTime) ? 0 : aTime);
    });
  }

  return copy.sort((a, b) => {
    const aDue = Date.parse(a.due_at);
    const bDue = Date.parse(b.due_at);
    if (aDue !== bDue) return aDue - bDue;
    return PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
  });
}

/**
 * Build the deep-link URL to open a contact's inbox chat pre-filled with the
 * task title as a draft message, or `null` when the task has no linked contact.
 */
export function buildTaskChatHref(
  task: Pick<Task, "contact_id" | "title">,
): string | null {
  if (!task.contact_id) return null;
  return `/inbox?contact=${encodeURIComponent(task.contact_id)}&draft=${encodeURIComponent(task.title)}`;
}
