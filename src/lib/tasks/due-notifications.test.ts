import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  base64UrlEncode,
  generateVapidKeyPair,
} from "@/lib/notifications/web-push";
import {
  buildTaskDueCopy,
  processDueTaskNotifications,
} from "./due-notifications";

interface TaskRow {
  id: string;
  account_id: string;
  created_by: string | null;
  assigned_to: string | null;
  contact_id: string | null;
  title: string;
  description: string | null;
  task_type: string;
  status: "pending" | "completed";
  due_at: string;
  due_notified_at: string | null;
  contact?: { name?: string | null; phone?: string | null } | null;
}

interface DbState {
  tasks: TaskRow[];
  profiles: Array<{ user_id: string; account_id: string }>;
  notifications: Array<Record<string, unknown>>;
  push_subscriptions: Array<{
    id: string;
    user_id: string;
    account_id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
  }>;
  claimFailIds: Set<string>;
}

function makeFakeDb(state: DbState): SupabaseClient {
  return {
    from(table: string) {
      const rows = (state as unknown as Record<string, Record<string, unknown>[]>)[
        table
      ];
      if (!rows) throw new Error(`Unexpected table ${table}`);

      let mode: "select" | "update" | "insert" | "delete" = "select";
      let patch: Record<string, unknown> = {};
      let insertRows: Record<string, unknown>[] = [];
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      let orderCol: string | null = null;
      let orderAsc = true;
      let limitVal = Infinity;

      const exec = () => {
        if (mode === "insert") {
          for (const r of insertRows) rows.push({ ...r });
          return { data: insertRows, error: null };
        }
        const matched = rows.filter((r) => filters.every((f) => f(r)));
        if (mode === "delete") {
          const remaining = rows.filter((r) => !filters.every((f) => f(r)));
          rows.length = 0;
          rows.push(...remaining);
          return { data: matched, error: null };
        }
        if (mode === "update") {
          const updated: Record<string, unknown>[] = [];
          for (const r of matched) {
            if (table === "tasks" && state.claimFailIds.has(String(r.id))) {
              continue;
            }
            Object.assign(r, patch);
            updated.push({ ...r });
          }
          return { data: updated, error: null };
        }
        let out = matched.slice();
        if (orderCol) {
          out.sort((a, b) =>
            orderAsc
              ? String(a[orderCol!] ?? "").localeCompare(String(b[orderCol!] ?? ""))
              : String(b[orderCol!] ?? "").localeCompare(String(a[orderCol!] ?? "")),
          );
        }
        out = out.slice(0, limitVal);
        return { data: out.map((r) => ({ ...r })), error: null };
      };

      const builder: Record<string, unknown> = {
        select() {
          return builder;
        },
        update(values: Record<string, unknown>) {
          mode = "update";
          patch = values;
          return builder;
        },
        insert(values: Record<string, unknown> | Record<string, unknown>[]) {
          mode = "insert";
          insertRows = Array.isArray(values) ? values : [values];
          return builder;
        },
        delete() {
          mode = "delete";
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        is(col: string, val: unknown) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        in(col: string, vals: unknown[]) {
          filters.push((r) => vals.includes(r[col]));
          return builder;
        },
        lte(col: string, val: string) {
          filters.push((r) => String(r[col] ?? "") <= val);
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orderCol = col;
          orderAsc = opts?.ascending ?? true;
          return builder;
        },
        limit(n: number) {
          limitVal = n;
          return builder;
        },
        maybeSingle() {
          const res = exec();
          const list = res.data as unknown[];
          return Promise.resolve({ data: list[0] ?? null, error: null });
        },
        then(
          onFulfilled?: (v: { data: unknown; error: null }) => unknown,
          onRejected?: (e: unknown) => unknown,
        ) {
          return Promise.resolve(exec()).then(onFulfilled, onRejected);
        },
      };
      return builder;
    },
  } as unknown as SupabaseClient;
}

function makeSubKeys() {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    p256dh: base64UrlEncode(ecdh.getPublicKey()),
    auth: base64UrlEncode(crypto.randomBytes(16)),
  };
}

describe("buildTaskDueCopy", () => {
  it("formats task title with contact name and description", () => {
    expect(
      buildTaskDueCopy({
        title: "Call Priya",
        contactName: "Priya",
        description: "Confirm renewal pricing",
      }),
    ).toEqual({
      title: "Task due: Call Priya",
      body: "Priya · Confirm renewal pricing",
    });
  });

  it("uses fallback body when neither contact nor description exists", () => {
    expect(buildTaskDueCopy({ title: "Send quote" })).toEqual({
      title: "Task due: Send quote",
      body: "Scheduled reminder is due now",
    });
  });
});

describe("processDueTaskNotifications", () => {
  beforeEach(() => {
    const keys = generateVapidKeyPair();
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    process.env.VAPID_SUBJECT = "mailto:test@example.com";
  });

  it("claims due pending tasks, inserts notifications, delivers Web Push, and prunes 410 subscriptions", async () => {
    const now = new Date("2026-12-11T14:00:00.000Z");
    const state: DbState = {
      claimFailIds: new Set(["t-raced"]),
      profiles: [{ user_id: "u1", account_id: "a1" }],
      notifications: [],
      push_subscriptions: [
        {
          id: "sub-ok",
          user_id: "u1",
          account_id: "a1",
          endpoint: "https://push.example.com/ok",
          ...makeSubKeys(),
        },
        {
          id: "sub-gone",
          user_id: "u1",
          account_id: "a1",
          endpoint: "https://push.example.com/gone",
          ...makeSubKeys(),
        },
      ],
      tasks: [
        {
          id: "t-due",
          account_id: "a1",
          created_by: "u1",
          assigned_to: null,
          contact_id: "c1",
          title: "Follow up on quote",
          description: "Check discount approval",
          task_type: "follow_up",
          status: "pending",
          due_at: "2026-12-11T13:59:00.000Z",
          due_notified_at: null,
          contact: { name: "Ada" },
        },
        {
          id: "t-raced",
          account_id: "a1",
          created_by: "u1",
          assigned_to: null,
          contact_id: null,
          title: "Raced task",
          description: null,
          task_type: "other",
          status: "pending",
          due_at: "2026-12-11T13:59:00.000Z",
          due_notified_at: null,
        },
        {
          id: "t-future",
          account_id: "a1",
          created_by: "u1",
          assigned_to: null,
          contact_id: null,
          title: "Future task",
          description: null,
          task_type: "other",
          status: "pending",
          due_at: "2026-12-11T15:00:00.000Z",
          due_notified_at: null,
        },
        {
          id: "t-already",
          account_id: "a1",
          created_by: "u1",
          assigned_to: null,
          contact_id: null,
          title: "Already notified",
          description: null,
          task_type: "other",
          status: "pending",
          due_at: "2026-12-11T13:00:00.000Z",
          due_notified_at: "2026-12-11T13:00:05.000Z",
        },
        {
          id: "t-done",
          account_id: "a1",
          created_by: "u1",
          assigned_to: null,
          contact_id: null,
          title: "Completed task",
          description: null,
          task_type: "other",
          status: "completed",
          due_at: "2026-12-11T13:00:00.000Z",
          due_notified_at: null,
        },
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/gone")) {
        return new Response("Expired", { status: 410 });
      }
      return new Response(null, { status: 201 });
    });

    const result = await processDueTaskNotifications(
      makeFakeDb(state),
      50,
      now,
      undefined,
      fetchMock as unknown as typeof fetch,
    );

    expect(result).toEqual({
      processed: 1,
      notified: 1,
      pushSent: 1,
      pushFailed: 0,
      pushExpired: 1,
    });

    expect(state.notifications).toHaveLength(1);
    expect(state.notifications[0]).toMatchObject({
      account_id: "a1",
      user_id: "u1",
      type: "task_due",
      task_id: "t-due",
      contact_id: "c1",
      title: "Task due: Follow up on quote",
      body: "Ada · Check discount approval",
    });

    expect(state.tasks.find((t) => t.id === "t-due")?.due_notified_at).toBe(
      now.toISOString(),
    );
    // Expired subscription was pruned, valid subscription remains.
    expect(state.push_subscriptions.map((s) => s.id)).toEqual(["sub-ok"]);
  });

  it("returns migrationPending cleanly when due_notified_at column is missing", async () => {
    const fakeMissingColumnDb = {
      from() {
        const builder: Record<string, unknown> = {
          select: () => builder,
          eq: () => builder,
          is: () => builder,
          lte: () => builder,
          order: () => builder,
          limit: () =>
            Promise.resolve({
              data: null,
              error: {
                code: "42703",
                message: "column tasks.due_notified_at does not exist",
              },
            }),
        };
        return builder;
      },
    } as unknown as SupabaseClient;

    const result = await processDueTaskNotifications(fakeMissingColumnDb);
    expect(result).toEqual({
      processed: 0,
      notified: 0,
      pushSent: 0,
      pushFailed: 0,
      pushExpired: 0,
      migrationPending: true,
    });
  });
});
