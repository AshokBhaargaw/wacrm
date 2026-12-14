import type { SupabaseClient } from "@supabase/supabase-js";
import type { ScheduledMessage, Task } from "@/types";
import {
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
} from "@/lib/tasks/validation";

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export interface ConversationSessionTarget {
  conversationId: string;
  sessionExpiresAt: Date;
}

export function isScheduleOutside24hWindow(params: {
  target: Date | null;
  sessionExpiresAt?: Date | null;
  warnAfter24h?: boolean;
  nowMs?: number;
}): boolean {
  if (!params.target) return false;
  const targetMs = params.target.getTime();
  if (Number.isNaN(targetMs)) return false;

  if (params.sessionExpiresAt) {
    return targetMs >= params.sessionExpiresAt.getTime();
  }
  if (params.warnAfter24h) {
    const nowMs = params.nowMs ?? Date.now();
    return targetMs > nowMs + TWENTY_FOUR_HOURS_MS;
  }
  return false;
}

export function buildFollowUpTaskPayload(params: {
  text: string;
  dueAtIso: string;
  contactId?: string | null;
}): {
  title: string;
  description: string | null;
  task_type: "follow_up";
  priority: "medium";
  due_at: string;
  contact_id: string | null;
} {
  const trimmed = params.text.trim();
  const title =
    trimmed.length > TASK_TITLE_MAX_LENGTH
      ? `${trimmed.slice(0, TASK_TITLE_MAX_LENGTH - 1)}…`
      : trimmed;
  const description =
    trimmed.length > TASK_TITLE_MAX_LENGTH
      ? trimmed.slice(0, TASK_DESCRIPTION_MAX_LENGTH)
      : null;

  return {
    title,
    description,
    task_type: "follow_up",
    priority: "medium",
    due_at: params.dueAtIso,
    contact_id: params.contactId ?? null,
  };
}

export async function createFollowUpTaskFromMessage(params: {
  text: string;
  dueAtIso: string;
  contactId?: string | null;
}): Promise<{ ok: true; task: Task } | { ok: false; reason: string }> {
  const payload = buildFollowUpTaskPayload(params);
  if (!payload.title) {
    return { ok: false, reason: "Message text is required" };
  }

  const res = await fetch("/api/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as {
    task?: Task;
    error?: string;
  };

  if (!res.ok || !data.task) {
    return { ok: false, reason: data.error || `HTTP ${res.status}` };
  }

  return { ok: true, task: data.task };
}

export type ScheduleFollowUpResult =
  | { status: "scheduled"; scheduledMessage: ScheduledMessage }
  | { status: "needs_future_time"; target: ConversationSessionTarget }
  | { status: "no_conversation" }
  | { status: "error"; reason: string };

/**
 * Resolve the conversation for `contactId` (or use `knownConversationId`)
 * and compute when its 24-hour customer service window expires.
 * Returns `null` if no conversation exists for the contact yet.
 */
export async function resolveConversationSessionForContact(
  supabase: SupabaseClient,
  contactId: string,
  knownConversationId?: string | null,
): Promise<ConversationSessionTarget | null> {
  let conversationId = knownConversationId ?? null;

  if (!conversationId) {
    const { data: conv } = await supabase
      .from("conversations")
      .select("id")
      .eq("contact_id", contactId)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    conversationId = (conv?.id as string | undefined) ?? null;
  }

  if (!conversationId) return null;

  const { data: lastCustomerMsg } = await supabase
    .from("messages")
    .select("created_at")
    .eq("conversation_id", conversationId)
    .eq("sender_type", "customer")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const lastAtMs = lastCustomerMsg?.created_at
    ? Date.parse(lastCustomerMsg.created_at as string)
    : Number.NaN;

  const sessionExpiresAt = Number.isNaN(lastAtMs)
    ? new Date(0)
    : new Date(lastAtMs + 24 * 60 * 60 * 1000);

  return { conversationId, sessionExpiresAt };
}

export async function scheduleTextMessage(params: {
  conversationId: string;
  text: string;
  scheduledAtIso: string;
}): Promise<
  { ok: true; scheduledMessage: ScheduledMessage } | { ok: false; reason: string }
> {
  const res = await fetch("/api/whatsapp/scheduled", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      conversation_id: params.conversationId,
      message_type: "text",
      content_text: params.text,
      scheduled_at: params.scheduledAtIso,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    scheduled_message?: ScheduledMessage;
    error?: string;
  };

  if (!res.ok || !data.scheduled_message) {
    return { ok: false, reason: data.error || `HTTP ${res.status}` };
  }

  return { ok: true, scheduledMessage: data.scheduled_message };
}

/**
 * Schedule a follow-up task directly at its `due_at` timestamp when that
 * time is in the future, or indicate that a future time must be picked.
 */
export async function scheduleFollowUpAtDueTime(params: {
  supabase: SupabaseClient;
  task: Pick<Task, "title" | "due_at">;
  contactId: string;
  knownConversationId?: string | null;
  now?: Date;
}): Promise<ScheduleFollowUpResult> {
  const target = await resolveConversationSessionForContact(
    params.supabase,
    params.contactId,
    params.knownConversationId,
  );
  if (!target) {
    return { status: "no_conversation" };
  }

  const dueMs = Date.parse(params.task.due_at);
  const nowMs = (params.now ?? new Date()).getTime();
  if (Number.isNaN(dueMs) || dueMs <= nowMs) {
    return { status: "needs_future_time", target };
  }

  const result = await scheduleTextMessage({
    conversationId: target.conversationId,
    text: params.task.title,
    scheduledAtIso: new Date(dueMs).toISOString(),
  });

  if (!result.ok) {
    return { status: "error", reason: result.reason };
  }

  return { status: "scheduled", scheduledMessage: result.scheduledMessage };
}
