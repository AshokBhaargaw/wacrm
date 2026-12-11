import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { sendPushToUser } from "@/lib/tasks/due-notifications";

export async function POST(request: Request) {
  let ctx;
  try {
    ctx = await getCurrentAccount();
  } catch (err) {
    return toErrorResponse(err);
  }

  const body = (await request.json().catch(() => null)) as {
    title?: unknown;
    body?: unknown;
  } | null;

  const title =
    typeof body?.title === "string" && body.title.trim()
      ? body.title.trim().slice(0, 120)
      : "Test notification";
  const text =
    typeof body?.body === "string" && body.body.trim()
      ? body.body.trim().slice(0, 240)
      : "Push notifications are working. Task reminders and alerts will appear like this.";

  const result = await sendPushToUser(supabaseAdmin(), {
    userId: ctx.userId,
    accountId: ctx.accountId,
    payload: {
      title,
      body: text,
      icon: "/icon",
      tag: "wacrm-test-notification",
      url: "/tasks",
    },
  });

  return NextResponse.json(result);
}
