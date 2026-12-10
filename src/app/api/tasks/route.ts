import { NextResponse } from "next/server";
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { validateCreateTaskInput } from "@/lib/tasks/validation";
import { TASK_SELECT_QUERY, verifyTaskRelations } from "@/lib/tasks/relations";

const t = getT("Api");

export async function GET() {
  try {
    const ctx = await getCurrentAccount();

    const { data, error } = await ctx.supabase
      .from("tasks")
      .select(TASK_SELECT_QUERY)
      .eq("account_id", ctx.accountId)
      .order("due_at", { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ tasks: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  let ctx;
  try {
    ctx = await requireRole("agent");
  } catch (err) {
    return toErrorResponse(err);
  }

  const body = await request.json().catch(() => null);
  if (!body) {
    return NextResponse.json({ error: t("common.invalidJson") }, { status: 400 });
  }

  const parsed = validateCreateTaskInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: t(parsed.errorKey as never) }, { status: 400 });
  }

  const relCheck = await verifyTaskRelations(ctx.supabase, ctx.accountId, {
    contact_id: parsed.data.contact_id,
    assigned_to: parsed.data.assigned_to,
  });
  if (!relCheck.ok) {
    return NextResponse.json({ error: t(relCheck.errorKey as never) }, { status: 400 });
  }

  const { data, error } = await ctx.supabase
    .from("tasks")
    .insert({
      account_id: ctx.accountId,
      created_by: ctx.userId,
      ...parsed.data,
    })
    .select(TASK_SELECT_QUERY)
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ task: data }, { status: 201 });
}
