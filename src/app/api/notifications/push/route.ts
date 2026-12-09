import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import {
  getVapidPublicKey,
  isWebPushConfigured,
} from "@/lib/notifications/web-push";

const MAX_ENDPOINT_LEN = 2048;
const MAX_KEY_LEN = 512;

function isValidPushEndpoint(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_ENDPOINT_LEN) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return true;
    // Allow local dev push endpoints if any.
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const { searchParams } = new URL(request.url);
    const endpoint = searchParams.get("endpoint");

    let query = ctx.supabase
      .from("push_subscriptions")
      .select("id")
      .eq("user_id", ctx.userId)
      .limit(1);

    if (endpoint) {
      query = query.eq("endpoint", endpoint);
    }

    const { data, error } = await query;
    if (error) {
      console.error("[push GET] query failed:", error.message);
      return NextResponse.json(
        { error: "Failed to check push subscription" },
        { status: 500 },
      );
    }

    return NextResponse.json({
      configured: isWebPushConfigured(),
      publicKey: getVapidPublicKey(),
      subscribed: Boolean(data && data.length > 0),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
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
      endpoint?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown } | null;
    } | null;

    if (!isValidPushEndpoint(body?.endpoint)) {
      return NextResponse.json(
        { error: "Invalid push subscription endpoint" },
        { status: 400 },
      );
    }

    const p256dh = typeof body?.keys?.p256dh === "string" ? body.keys.p256dh.trim() : "";
    const auth = typeof body?.keys?.auth === "string" ? body.keys.auth.trim() : "";

    if (
      !p256dh ||
      !auth ||
      p256dh.length > MAX_KEY_LEN ||
      auth.length > MAX_KEY_LEN
    ) {
      return NextResponse.json(
        { error: "Invalid push subscription keys" },
        { status: 400 },
      );
    }

    const userAgent = request.headers.get("user-agent")?.slice(0, 512) ?? null;

    const { error } = await ctx.supabase.from("push_subscriptions").upsert(
      {
        account_id: ctx.accountId,
        user_id: ctx.userId,
        endpoint: body.endpoint.trim(),
        p256dh,
        auth,
        user_agent: userAgent,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,endpoint" },
    );

    if (error) {
      console.error("[push POST] upsert failed:", error.message);
      return NextResponse.json(
        { error: "Failed to save push subscription" },
        { status: 500 },
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const body = (await request.json().catch(() => null)) as {
      endpoint?: unknown;
    } | null;
    const endpoint =
      typeof body?.endpoint === "string" && body.endpoint.trim()
        ? body.endpoint.trim()
        : null;

    let query = ctx.supabase
      .from("push_subscriptions")
      .delete()
      .eq("user_id", ctx.userId);

    if (endpoint) {
      query = query.eq("endpoint", endpoint);
    }

    const { error } = await query;
    if (error) {
      console.error("[push DELETE] delete failed:", error.message);
      return NextResponse.json(
        { error: "Failed to remove push subscription" },
        { status: 500 },
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
