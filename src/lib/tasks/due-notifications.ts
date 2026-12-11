import type { SupabaseClient } from "@supabase/supabase-js";
import {
  pickContactDisplayName,
  truncateBody,
} from "@/lib/notifications/browser-notify";
import { sendPushToUsers } from "@/lib/notifications/web-push";

interface DueTaskRow {
  id: string;
  account_id: string;
  created_by: string | null;
  assigned_to: string | null;
  contact_id: string | null;
  title: string;
  description: string | null;
  task_type: string;
  due_at: string;
  contact?:
    | {
        name?: string | null;
        wa_username?: string | null;
        phone?: string | null;
      }
    | Array<{
        name?: string | null;
        wa_username?: string | null;
        phone?: string | null;
      }>
    | null;
}

export interface ProcessDueTasksResult {
  processed: number;
  notified: number;
  pushSent: number;
  pushFailed: number;
  pushExpired: number;
  migrationPending?: boolean;
}

export function buildTaskDueCopy(task: {
  title: string;
  description?: string | null;
  contactName?: string | null;
}): { title: string; body: string } {
  const title = `Task due: ${task.title.trim()}`;
  const contact = task.contactName?.trim();
  const desc = task.description?.trim();

  if (contact && desc) {
    return { title, body: truncateBody(`${contact} · ${desc}`) };
  }
  if (contact) {
    return { title, body: truncateBody(contact) };
  }
  if (desc) {
    return { title, body: truncateBody(desc) };
  }
  return { title, body: "Scheduled reminder is due now" };
}

export function taskHref(taskId: string): string {
  return `/tasks?task=${encodeURIComponent(taskId)}`;
}

/**
 * Find pending tasks whose `due_at <= now` and `due_notified_at IS NULL`,
 * atomically claim each one, insert an in-app `notifications` row (which
 * also wakes Realtime listeners), and deliver Web Push notifications to
 * the recipient's registered devices.
 */
export async function processDueTaskNotifications(
  adminDb: SupabaseClient,
  limit = 50,
  now = new Date(),
  accountId?: string,
  fetchImpl?: typeof fetch,
): Promise<ProcessDueTasksResult> {
  const nowIso = now.toISOString();

  let query = adminDb
    .from("tasks")
    .select(
      "id, account_id, created_by, assigned_to, contact_id, title, description, task_type, due_at, contact:contacts(name, wa_username, phone)",
    )
    .eq("status", "pending")
    .is("due_notified_at", null)
    .lte("due_at", nowIso);

  if (accountId) {
    query = query.eq("account_id", accountId);
  }

  const { data: dueTasks, error } = await query
    .order("due_at", { ascending: true })
    .limit(limit);

  if (error) {
    if (
      error.code === "42703" ||
      error.code === "PGRST204" ||
      /due_notified_at/i.test(error.message ?? "")
    ) {
      return {
        processed: 0,
        notified: 0,
        pushSent: 0,
        pushFailed: 0,
        pushExpired: 0,
        migrationPending: true,
      };
    }
    throw new Error(error.message);
  }

  if (!dueTasks || dueTasks.length === 0) {
    return {
      processed: 0,
      notified: 0,
      pushSent: 0,
      pushFailed: 0,
      pushExpired: 0,
    };
  }

  let processed = 0;
  let notified = 0;
  let pushSent = 0;
  let pushFailed = 0;
  let pushExpired = 0;

  for (const rawTask of dueTasks as DueTaskRow[]) {
    // Atomic claim prevents duplicate notifications across overlapping pollers/crons.
    const { data: claimed, error: claimErr } = await adminDb
      .from("tasks")
      .update({ due_notified_at: nowIso })
      .eq("id", rawTask.id)
      .eq("account_id", rawTask.account_id)
      .eq("status", "pending")
      .is("due_notified_at", null)
      .lte("due_at", nowIso)
      .select("id")
      .maybeSingle();

    if (claimErr) {
      console.error("[task-due] claim failed:", claimErr.message);
      continue;
    }
    if (!claimed) continue;

    processed += 1;

    const recipientUserId = rawTask.assigned_to ?? rawTask.created_by;
    if (!recipientUserId) continue;

    // Ensure recipient is still a member of this account.
    const { data: member } = await adminDb
      .from("profiles")
      .select("user_id")
      .eq("user_id", recipientUserId)
      .eq("account_id", rawTask.account_id)
      .maybeSingle();

    if (!member) continue;

    const contactObj = Array.isArray(rawTask.contact)
      ? rawTask.contact[0]
      : rawTask.contact;
    const contactName = pickContactDisplayName(contactObj);
    const { title, body } = buildTaskDueCopy({
      title: rawTask.title,
      description: rawTask.description,
      contactName,
    });

    const { error: notifErr } = await adminDb.from("notifications").insert({
      account_id: rawTask.account_id,
      user_id: recipientUserId,
      type: "task_due",
      task_id: rawTask.id,
      contact_id: rawTask.contact_id ?? null,
      title,
      body,
    });

    if (notifErr) {
      console.error("[task-due] notification insert failed:", notifErr.message);
    } else {
      notified += 1;
    }

    const pushResult = await sendPushToUsers({
      supabaseAdmin: adminDb,
      accountId: rawTask.account_id,
      userIds: [recipientUserId],
      payload: {
        title,
        body,
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        tag: `task-due:${rawTask.id}`,
        url: taskHref(rawTask.id),
        taskId: rawTask.id,
      },
      fetchImpl,
    });

    pushSent += pushResult.sent;
    pushFailed += pushResult.failed;
    pushExpired += pushResult.removed;
  }

  return { processed, notified, pushSent, pushFailed, pushExpired };
}
