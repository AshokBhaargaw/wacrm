import type { SupabaseClient } from "@supabase/supabase-js";

export const TASK_SELECT_QUERY =
  "*, contact:contacts(id, name, phone, email, company)";

/**
 * Verify that optional `contact_id` and `assigned_to` belong to `accountId`
 * so cross-tenant UUIDs cannot be linked to a task.
 */
export async function verifyTaskRelations(
  supabase: SupabaseClient,
  accountId: string,
  relations: {
    contact_id?: string | null;
    assigned_to?: string | null;
  },
): Promise<{ ok: true } | { ok: false; errorKey: string; error: string }> {
  if (relations.contact_id) {
    const { data, error } = await supabase
      .from("contacts")
      .select("id")
      .eq("id", relations.contact_id)
      .eq("account_id", accountId)
      .maybeSingle();
    if (error || !data) {
      return {
        ok: false,
        errorKey: "tasks.contactNotFound",
        error: "Contact not found in this account",
      };
    }
  }

  if (relations.assigned_to) {
    const { data, error } = await supabase
      .from("profiles")
      .select("user_id")
      .eq("user_id", relations.assigned_to)
      .eq("account_id", accountId)
      .maybeSingle();
    if (error || !data) {
      return {
        ok: false,
        errorKey: "tasks.assigneeNotFound",
        error: "Assignee is not a member of this account",
      };
    }
  }

  return { ok: true };
}
