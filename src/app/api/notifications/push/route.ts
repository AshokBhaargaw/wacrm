import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import {
  getOrCreateVapidKeys,
  getVapidPublicKey,
  isValidPushEndpoint,
  isWebPushConfigured,
} from "@/lib/notifications/web-push";

const MAX_KEY_LEN = 512;

function isMissingPushTableError(err: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!err) return false;
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    (/push_subscriptions/i.test(err.message ?? "") &&
      /does not exist|could not find|schema cache/i.test(err.message ?? ""))
  );
}

async function resolvePublicKey(): Promise<string | null> {
  const envKey = getVapidPublicKey();
  if (envKey && isWebPushConfigured()) return envKey;
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY ||
    !process.env.ENCRYPTION_KEY
  ) {
    return envKey;
  }
  try {
    const keys = await getOrCreateVapidKeys(supabaseAdmin());
    return keys.publicKey;
  } catch (err) {
    console.warn(
      "[push] failed to resolve VAPID key:",
      err instanceof Error ? err.message : err,
    );
    return null;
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
      if (isMissingPushTableError(error)) {
        return NextResponse.json({
          configured: false,
          publicKey: null,
          subscribed: false,
          migrationPending: true,
        });
      }
      console.error("[push GET] query failed:", error.message);
      return NextResponse.json(
        { error: "Failed to check push subscription" },
        { status: 500 },
      );
    }

    const publicKey = await resolvePublicKey();

    return NextResponse.json({
      configured: Boolean(publicKey),
      publicKey,
      subscribed: Boolean(data && data.length > 0),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const publicKey = await resolvePublicKey();
    if (!publicKey) {
      return NextResponse.json(
        { error: "Web Push is not configured on this server" },
        { status: 503 },
      );
    }

    const body = (await request.json().catch(() => null)) as {
      endpoint?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown } | null;
    } | null;

    if (
      typeof body?.endpoint !== "string" ||
      body.endpoint.trim().length === 0 ||
      body.endpoint.trim().length > 2048 ||
      !isValidPushEndpoint(body.endpoint.trim())
    ) {
      return NextResponse.json(
        { error: "Invalid push subscription endpoint" },
        { status: 400 },
      );
    }

    const p256dh =
      typeof body?.keys?.p256dh === "string" ? body.keys.p256dh.trim() : "";
    const auth =
      typeof body?.keys?.auth === "string" ? body.keys.auth.trim() : "";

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
      if (isMissingPushTableError(error)) {
        return NextResponse.json(
          { error: "Push notifications table is not migrated yet" },
          { status: 503 },
        );
      }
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
      if (isMissingPushTableError(error)) {
        return NextResponse.json({ ok: true });
      }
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
