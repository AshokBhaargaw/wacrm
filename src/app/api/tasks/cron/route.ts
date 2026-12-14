import { NextResponse } from "next/server";
import { authorizeCronRequest } from "@/lib/auth/cron";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { processDueTaskNotifications } from "@/lib/tasks/due-notifications";

/**
 * Drain due pending tasks whose `due_at <= now()` and send in-app + Web Push
 * notifications. Accepts `x-cron-secret` (`AUTOMATION_CRON_SECRET`) or
 * `Authorization: Bearer` (`CRON_SECRET` / `AUTOMATION_CRON_SECRET`),
 * matching `/api/whatsapp/scheduled/cron`.
 */
export async function GET(request: Request) {
  const authError = authorizeCronRequest(request);
  if (authError) return authError;

  try {
    const result = await processDueTaskNotifications(supabaseAdmin());
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Cron run failed";
    console.error("[tasks-cron] failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
