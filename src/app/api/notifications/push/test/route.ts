import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { sendPushToUsers } from "@/lib/notifications/web-push";

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();

    const body = (await request.json().catch(() => null)) as {
      title?: unknown;
      body?: unknown;
    } | null;

    const title =
      typeof body?.title === "string" && body.title.trim()
        ? body.title.trim().slice(0, 120)
        : "Test notification";
    const messageBody =
      typeof body?.body === "string" && body.body.trim()
        ? body.body.trim().slice(0, 240)
        : "Notifications are working. Task reminders and new customer messages will show up like this.";

    const result = await sendPushToUsers({
      supabaseAdmin: supabaseAdmin(),
      accountId: ctx.accountId,
      userIds: [ctx.userId],
      payload: {
        title,
        body: messageBody,
        url: "/tasks",
        tag: "wacrm-test-notification",
      },
    });

    if (result.sent === 0 && result.failed === 0) {
      return NextResponse.json(
        { error: "No active push subscription found for this account", ...result },
        { status: 404 },
      );
    }

    return NextResponse.json({ ok: result.sent > 0, ...result });
  } catch (err) {
    return toErrorResponse(err);
  }
}
