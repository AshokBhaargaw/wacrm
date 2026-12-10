import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { isUuid } from "@/lib/api/v1/pagination";
import { getT } from "@/lib/i18n/translate";
import { validateUpdateTaskInput } from "@/lib/tasks/validation";
import { TASK_SELECT_QUERY, verifyTaskRelations } from "@/lib/tasks/relations";

const t = getT("Api");

function notFound() {
  return NextResponse.json({ error: t("common.notFound") }, { status: 404 });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  let ctx;
  try {
    ctx = await requireRole("agent");
  } catch (err) {
    return toErrorResponse(err);
  }

  if (!isUuid(id)) return notFound();

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: t("common.invalidJson") }, { status: 400 });
  }

  const parsed = validateUpdateTaskInput(body);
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

  if (Object.keys(parsed.data).length === 0) {
    const { data, error } = await ctx.supabase
      .from("tasks")
      .select(TASK_SELECT_QUERY)
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!data) return notFound();
    return NextResponse.json({ task: data });
  }

  const { data, error } = await ctx.supabase
    .from("tasks")
    .update(parsed.data)
    .eq("id", id)
    .eq("account_id", ctx.accountId)
    .select(TASK_SELECT_QUERY)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) return notFound();

  return NextResponse.json({ task: data });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  let ctx;
  try {
    ctx = await requireRole("agent");
  } catch (err) {
    return toErrorResponse(err);
  }

  if (!isUuid(id)) return notFound();

  const { data, error } = await ctx.supabase
    .from("tasks")
    .delete()
    .eq("id", id)
    .eq("account_id", ctx.accountId)
    .select("id");

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data || data.length === 0) return notFound();

  return NextResponse.json({ ok: true });
}
