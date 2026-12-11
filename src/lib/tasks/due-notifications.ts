import type { SupabaseClient } from "@supabase/supabase-js";
import {
  pickContactDisplayName,
  truncateBody,
} from "@/lib/notifications/browser-notify";
import {
  getOrCreateVapidKeys,
  sendWebPushNotification,
  type WebPushPayload,
} from "@/lib/notifications/web-push";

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

interface PushSubRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface ProcessDueTasksResult {
  processed: number;
  notified: number;
  pushSent: number;
  pushFailed: number;
  pushExpired: number;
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
 * Send a Web Push payload to all registered devices for `userId` in `accountId`.
 * Automatically prunes expired (404 / 410) subscriptions.
 */
export async function sendPushToUser(
  adminDb: SupabaseClient,
  opts: {
    userId: string;
    accountId: string;
    payload: WebPushPayload;
    fetchImpl?: typeof fetch;
  },
): Promise<{ sent: number; failed: number; expired: number }> {
  const { data: subs, error } = await adminDb
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", opts.userId)
    .eq("account_id", opts.accountId);

  if (error) {
    console.error("[task-push] failed to load subscriptions:", error.message);
    return { sent: 0, failed: 0, expired: 0 };
  }

  const rows = (subs ?? []) as PushSubRow[];
  if (rows.length === 0) {
    return { sent: 0, failed: 0, expired: 0 };
  }

  let vapid;
  try {
    vapid = await getOrCreateVapidKeys(adminDb);
  } catch (err) {
    console.error(
      "[task-push] failed to resolve VAPID keys:",
      err instanceof Error ? err.message : err,
    );
    return { sent: 0, failed: rows.length, expired: 0 };
  }

  const expiredIds: string[] = [];
  let sent = 0;
  let failed = 0;

  const results = await Promise.allSettled(
    rows.map(async (sub) => {
      const res = await sendWebPushNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        opts.payload,
        vapid,
        opts.fetchImpl,
      );
      return { id: sub.id, res };
    }),
  );

  for (const outcome of results) {
    if (outcome.status === "rejected") {
      failed += 1;
      continue;
    }
    const { id, res } = outcome.value;
    if (res.ok) {
      sent += 1;
    } else if (res.expired) {
      expiredIds.push(id);
    } else {
      failed += 1;
      console.warn(
        `[task-push] delivery failed (${res.status}): ${res.error}`,
      );
    }
  }

  if (expiredIds.length > 0) {
    await adminDb.from("push_subscriptions").delete().in("id", expiredIds);
  }

  return { sent, failed, expired: expiredIds.length };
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

    const pushResult = await sendPushToUser(adminDb, {
      userId: recipientUserId,
      accountId: rawTask.account_id,
      payload: {
        title,
        body,
        icon: "/icon",
        tag: `task-due:${rawTask.id}`,
        url: taskHref(rawTask.id),
        taskId: rawTask.id,
      },
      fetchImpl,
    });

    pushSent += pushResult.sent;
    pushFailed += pushResult.failed;
    pushExpired += pushResult.expired;
  }

  return { processed, notified, pushSent, pushFailed, pushExpired };
}
