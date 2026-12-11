import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import {
  base64UrlDecode,
  isValidPushEndpoint,
} from "@/lib/notifications/web-push";

export async function POST(request: Request) {
  let ctx;
  try {
    ctx = await getCurrentAccount();
  } catch (err) {
    return toErrorResponse(err);
  }

  const body = (await request.json().catch(() => null)) as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown } | null;
  } | null;

  const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
  const p256dh =
    typeof body?.keys?.p256dh === "string" ? body.keys.p256dh.trim() : "";
  const auth = typeof body?.keys?.auth === "string" ? body.keys.auth.trim() : "";

  if (!endpoint || !isValidPushEndpoint(endpoint)) {
    return NextResponse.json(
      { error: "A valid HTTPS push endpoint is required" },
      { status: 400 },
    );
  }

  let validKeys = false;
  try {
    const pub = base64UrlDecode(p256dh);
    const authBuf = base64UrlDecode(auth);
    validKeys = pub.length === 65 && pub[0] === 0x04 && authBuf.length === 16;
  } catch {
    validKeys = false;
  }

  if (!validKeys) {
    return NextResponse.json(
      { error: "Invalid Web Push subscription keys" },
      { status: 400 },
    );
  }

  const userAgent = request.headers.get("user-agent")?.slice(0, 500) ?? null;

  const { error } = await ctx.supabase.from("push_subscriptions").upsert(
    {
      account_id: ctx.accountId,
      user_id: ctx.userId,
      endpoint,
      p256dh,
      auth,
      user_agent: userAgent,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,endpoint" },
  );

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  let ctx;
  try {
    ctx = await getCurrentAccount();
  } catch (err) {
    return toErrorResponse(err);
  }

  const body = (await request.json().catch(() => null)) as {
    endpoint?: unknown;
  } | null;
  const endpoint =
    typeof body?.endpoint === "string" ? body.endpoint.trim() : "";

  let query = ctx.supabase
    .from("push_subscriptions")
    .delete()
    .eq("user_id", ctx.userId);

  if (endpoint) {
    query = query.eq("endpoint", endpoint);
  }

  const { error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
