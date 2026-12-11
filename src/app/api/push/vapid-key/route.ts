import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { getOrCreateVapidKeys } from "@/lib/notifications/web-push";

export async function GET() {
  try {
    await getCurrentAccount();
    const vapid = await getOrCreateVapidKeys(supabaseAdmin());
    return NextResponse.json({ publicKey: vapid.publicKey });
  } catch (err) {
    return toErrorResponse(err);
  }
}
