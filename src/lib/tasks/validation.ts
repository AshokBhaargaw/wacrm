import { isUuid } from "@/lib/api/v1/pagination";
import type { TaskPriority, TaskStatus, TaskType } from "@/types";

export const TASK_TYPES: readonly TaskType[] = [
  "follow_up",
  "message",
  "call",
  "meeting",
  "other",
] as const;

export const TASK_PRIORITIES: readonly TaskPriority[] = [
  "low",
  "medium",
  "high",
] as const;

export const TASK_STATUSES: readonly TaskStatus[] = [
  "pending",
  "completed",
] as const;

export const TASK_TITLE_MAX_LENGTH = 200;
export const TASK_DESCRIPTION_MAX_LENGTH = 2000;

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errorKey: string; error: string };

export interface ValidatedCreateTask {
  title: string;
  description: string | null;
  task_type: TaskType;
  priority: TaskPriority;
  due_at: string;
  contact_id: string | null;
  assigned_to: string | null;
}

export interface ValidatedUpdateTask {
  title?: string;
  description?: string | null;
  task_type?: TaskType;
  priority?: TaskPriority;
  status?: TaskStatus;
  completed_at?: string | null;
  due_at?: string;
  contact_id?: string | null;
  assigned_to?: string | null;
}

function isOneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

function parseDueAt(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

function parseOptionalUuid(
  value: unknown,
  field: string,
): { ok: true; value: string | null } | { ok: false; errorKey: string; error: string } {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }
  if (typeof value !== "string" || !isUuid(value)) {
    return {
      ok: false,
      errorKey: field === "contact_id" ? "tasks.invalidContact" : "tasks.invalidAssignee",
      error: `Invalid ${field}`,
    };
  }
  return { ok: true, value };
}

export function validateCreateTaskInput(
  body: unknown,
): ValidationResult<ValidatedCreateTask> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      ok: false,
      errorKey: "common.invalidRequestBody",
      error: "Invalid request body",
    };
  }

  const raw = body as Record<string, unknown>;
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title) {
    return {
      ok: false,
      errorKey: "tasks.titleRequired",
      error: "Task title is required",
    };
  }
  if (title.length > TASK_TITLE_MAX_LENGTH) {
    return {
      ok: false,
      errorKey: "tasks.titleTooLong",
      error: `Task title must be ${TASK_TITLE_MAX_LENGTH} characters or fewer`,
    };
  }

  const dueAt = parseDueAt(raw.due_at);
  if (!dueAt) {
    return {
      ok: false,
      errorKey: "tasks.dueAtRequired",
      error: "A valid due date and time is required",
    };
  }

  const taskType: TaskType =
    raw.task_type === undefined
      ? "follow_up"
      : isOneOf(raw.task_type, TASK_TYPES)
        ? raw.task_type
        : (() => {
            return "invalid" as unknown as TaskType;
          })();
  if (!isOneOf(taskType, TASK_TYPES)) {
    return {
      ok: false,
      errorKey: "tasks.invalidType",
      error: "Invalid task type",
    };
  }

  const priority: TaskPriority =
    raw.priority === undefined
      ? "medium"
      : isOneOf(raw.priority, TASK_PRIORITIES)
        ? raw.priority
        : ("invalid" as unknown as TaskPriority);
  if (!isOneOf(priority, TASK_PRIORITIES)) {
    return {
      ok: false,
      errorKey: "tasks.invalidPriority",
      error: "Invalid task priority",
    };
  }

  let description: string | null = null;
  if (raw.description !== undefined && raw.description !== null) {
    if (typeof raw.description !== "string") {
      return {
        ok: false,
        errorKey: "tasks.invalidDescription",
        error: "Description must be text",
      };
    }
    const trimmed = raw.description.trim();
    if (trimmed.length > TASK_DESCRIPTION_MAX_LENGTH) {
      return {
        ok: false,
        errorKey: "tasks.descriptionTooLong",
        error: `Description must be ${TASK_DESCRIPTION_MAX_LENGTH} characters or fewer`,
      };
    }
    description = trimmed || null;
  }

  const contactRes = parseOptionalUuid(raw.contact_id, "contact_id");
  if (!contactRes.ok) return contactRes;

  const assigneeRes = parseOptionalUuid(raw.assigned_to, "assigned_to");
  if (!assigneeRes.ok) return assigneeRes;

  return {
    ok: true,
    data: {
      title,
      description,
      task_type: taskType,
      priority,
      due_at: dueAt,
      contact_id: contactRes.value,
      assigned_to: assigneeRes.value,
    },
  };
}

export function validateUpdateTaskInput(
  body: unknown,
  now: Date = new Date(),
): ValidationResult<ValidatedUpdateTask> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      ok: false,
      errorKey: "common.invalidRequestBody",
      error: "Invalid request body",
    };
  }

  const raw = body as Record<string, unknown>;
  const update: ValidatedUpdateTask = {};

  if ("title" in raw) {
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (!title) {
      return {
        ok: false,
        errorKey: "tasks.titleRequired",
        error: "Task title is required",
      };
    }
    if (title.length > TASK_TITLE_MAX_LENGTH) {
      return {
        ok: false,
        errorKey: "tasks.titleTooLong",
        error: `Task title must be ${TASK_TITLE_MAX_LENGTH} characters or fewer`,
      };
    }
    update.title = title;
  }

  if ("description" in raw) {
    if (raw.description === null || raw.description === "") {
      update.description = null;
    } else if (typeof raw.description === "string") {
      const trimmed = raw.description.trim();
      if (trimmed.length > TASK_DESCRIPTION_MAX_LENGTH) {
        return {
          ok: false,
          errorKey: "tasks.descriptionTooLong",
          error: `Description must be ${TASK_DESCRIPTION_MAX_LENGTH} characters or fewer`,
        };
      }
      update.description = trimmed || null;
    } else {
      return {
        ok: false,
        errorKey: "tasks.invalidDescription",
        error: "Description must be text",
      };
    }
  }

  if ("task_type" in raw) {
    if (!isOneOf(raw.task_type, TASK_TYPES)) {
      return {
        ok: false,
        errorKey: "tasks.invalidType",
        error: "Invalid task type",
      };
    }
    update.task_type = raw.task_type;
  }

  if ("priority" in raw) {
    if (!isOneOf(raw.priority, TASK_PRIORITIES)) {
      return {
        ok: false,
        errorKey: "tasks.invalidPriority",
        error: "Invalid task priority",
      };
    }
    update.priority = raw.priority;
  }

  if ("due_at" in raw) {
    const dueAt = parseDueAt(raw.due_at);
    if (!dueAt) {
      return {
        ok: false,
        errorKey: "tasks.dueAtRequired",
        error: "A valid due date and time is required",
      };
    }
    update.due_at = dueAt;
  }

  if ("status" in raw) {
    if (!isOneOf(raw.status, TASK_STATUSES)) {
      return {
        ok: false,
        errorKey: "tasks.invalidStatus",
        error: "Invalid task status",
      };
    }
    update.status = raw.status;
    update.completed_at =
      raw.status === "completed" ? now.toISOString() : null;
  }

  if ("contact_id" in raw) {
    const contactRes = parseOptionalUuid(raw.contact_id, "contact_id");
    if (!contactRes.ok) return contactRes;
    update.contact_id = contactRes.value;
  }

  if ("assigned_to" in raw) {
    const assigneeRes = parseOptionalUuid(raw.assigned_to, "assigned_to");
    if (!assigneeRes.ok) return assigneeRes;
    update.assigned_to = assigneeRes.value;
  }

  return { ok: true, data: update };
}
