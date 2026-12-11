import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { processDueTaskNotifications } from "@/lib/tasks/due-notifications";

/**
 * Trigger due-time notifications for any pending tasks whose `due_at <= now()`
 * in the caller's account. Used by open dashboard tabs so task reminders fire
 * right on the due minute even in serverless deployments without a background
 * setInterval poller.
 */
export async function POST() {
  try {
    const ctx = await getCurrentAccount();
    const result = await processDueTaskNotifications(
      supabaseAdmin(),
      25,
      new Date(),
      ctx.accountId,
    );
    return NextResponse.json(result);
  } catch (err) {
    return toErrorResponse(err);
  }
}
