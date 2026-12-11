import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { processDueTaskNotifications } from "@/lib/tasks/due-notifications";

/**
 * Drain due pending tasks whose `due_at <= now()` and send in-app + Web Push
 * notifications. Secured with `AUTOMATION_CRON_SECRET` via `x-cron-secret`,
 * matching `/api/whatsapp/scheduled/cron`.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET;
  if (!expected) {
    return NextResponse.json(
      { error: "cron not configured" },
      { status: 503 },
    );
  }

  const supplied = request.headers.get("x-cron-secret") ?? "";
  const suppliedBuf = Buffer.from(supplied);
  const expectedBuf = Buffer.from(expected);
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await processDueTaskNotifications(supabaseAdmin());
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Cron run failed";
    console.error("[tasks-cron] failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
