"use client";

import { useEffect, useId, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";

/**
 * Count of pending tasks that are overdue or due today for the current
 * account. Used by the sidebar to show a badge on the Tasks tab.
 */
export function useDueTasksCount(): number {
  const { accountId } = useAuth();
  const [count, setCount] = useState(0);
  const instanceId = useId();

  useEffect(() => {
    if (!accountId) return;
    const supabase = createClient();
    let cancelled = false;

    const loadCount = async () => {
      const endOfToday = new Date();
      endOfToday.setHours(23, 59, 59, 999);

      const { count: dueCount, error } = await supabase
        .from("tasks")
        .select("*", { count: "exact", head: true })
        .eq("account_id", accountId)
        .eq("status", "pending")
        .lte("due_at", endOfToday.toISOString());

      if (cancelled || error) return;
      setCount(dueCount ?? 0);
    };

    void loadCount();

    const interval = window.setInterval(() => {
      void loadCount();
    }, 60_000);

    const channel = supabase
      .channel(`tasks-due-count:${accountId}:${instanceId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "tasks",
          filter: `account_id=eq.${accountId}`,
        },
        () => {
          void loadCount();
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      supabase.removeChannel(channel);
    };
  }, [accountId, instanceId]);

  return accountId ? count : 0;
}
