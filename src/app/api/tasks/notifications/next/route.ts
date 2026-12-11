import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";

function isMissingDueNotifiedColumn(err: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!err) return false;
  return (
    err.code === "42703" ||
    err.code === "PGRST204" ||
    /due_notified_at/i.test(err.message ?? "")
  );
}

/**
 * Return the earliest pending un-notified task's `due_at` for the current user.
 * Avoids exposing schema drift as a 400 Bad Request in browser dev tools if
 * migration 063 hasn't been applied yet.
 */
export async function GET() {
  try {
    const ctx = await getCurrentAccount();

    const { data, error } = await ctx.supabase
      .from("tasks")
      .select("due_at")
      .eq("account_id", ctx.accountId)
      .eq("status", "pending")
      .is("due_notified_at", null)
      .or(
        `assigned_to.eq.${ctx.userId},and(assigned_to.is.null,created_by.eq.${ctx.userId})`,
      )
      .order("due_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (error) {
      if (isMissingDueNotifiedColumn(error)) {
        return NextResponse.json({ nextDueAt: null, migrationPending: true });
      }
      console.error("[tasks-next-due] query failed:", error.message);
      return NextResponse.json({ nextDueAt: null });
    }

    return NextResponse.json({
      nextDueAt: (data?.due_at as string | undefined) ?? null,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
