import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import {
  isWebPushConfigured,
  sendPushToUsers,
} from "@/lib/notifications/web-push";

function supabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();

    if (!isWebPushConfigured()) {
      return NextResponse.json(
        { error: "Web Push is not configured on this server" },
        { status: 503 },
      );
    }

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
        : "Push notifications are working. New customer messages will show up like this.";

    const result = await sendPushToUsers({
      supabaseAdmin: supabaseAdmin(),
      accountId: ctx.accountId,
      userIds: [ctx.userId],
      payload: {
        title,
        body: messageBody,
        url: "/inbox",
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
