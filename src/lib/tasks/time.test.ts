import { describe, expect, it } from "vitest";
import {
  buildTaskChatHref,
  computeQuickDueDate,
  computeSnoozeDate,
  computeTaskCounts,
  fromLocalDateTimeInputs,
  getTaskBucket,
  sortTasksForTab,
  toLocalDateTimeInputs,
} from "./time";

describe("task time helpers", () => {
  const now = new Date(2026, 11, 10, 11, 0, 0, 0); // Dec 10, 2026 11:00 local

  it("buckets tasks into overdue, today, upcoming, and completed", () => {
    const overdue = {
      status: "pending" as const,
      due_at: new Date(2026, 11, 10, 10, 30).toISOString(),
    };
    const today = {
      status: "pending" as const,
      due_at: new Date(2026, 11, 10, 16, 0).toISOString(),
    };
    const upcoming = {
      status: "pending" as const,
      due_at: new Date(2026, 11, 11, 9, 0).toISOString(),
    };
    const completedPast = {
      status: "completed" as const,
      due_at: new Date(2026, 11, 9, 9, 0).toISOString(),
    };

    expect(getTaskBucket(overdue, now)).toBe("overdue");
    expect(getTaskBucket(today, now)).toBe("today");
    expect(getTaskBucket(upcoming, now)).toBe("upcoming");
    expect(getTaskBucket(completedPast, now)).toBe("completed");

    expect(computeTaskCounts([overdue, today, upcoming, completedPast], now)).toEqual({
      allOpen: 3,
      overdue: 1,
      today: 1,
      upcoming: 1,
      completed: 1,
      attention: 2,
    });
  });

  it("computes quick due presets and snooze dates", () => {
    expect(computeQuickDueDate("30m", now).getTime()).toBe(
      new Date(2026, 11, 10, 11, 30).getTime(),
    );
    expect(computeQuickDueDate("1h", now).getTime()).toBe(
      new Date(2026, 11, 10, 12, 0).getTime(),
    );
    expect(computeQuickDueDate("tomorrow_9am", now).getTime()).toBe(
      new Date(2026, 11, 11, 9, 0).getTime(),
    );
    expect(computeSnoozeDate("next_week", now).getTime()).toBe(
      new Date(2026, 11, 17, 9, 0).getTime(),
    );
  });

  it("round-trips local date and time input strings", () => {
    const sample = new Date(2026, 11, 10, 14, 45, 0, 0);
    const { date, time } = toLocalDateTimeInputs(sample);
    expect(date).toBe("2026-12-10");
    expect(time).toBe("14:45");

    const iso = fromLocalDateTimeInputs(date, time);
    expect(iso).toBe(sample.toISOString());
    expect(fromLocalDateTimeInputs("2026-02-31", "09:00")).toBeNull();
  });

  it("sorts open tasks by due_at asc (priority tiebreak) and completed by completed_at desc", () => {
    const t1 = {
      id: "1",
      status: "pending" as const,
      priority: "low" as const,
      due_at: "2026-12-10T10:00:00.000Z",
      completed_at: null,
      updated_at: "2026-12-10T08:00:00.000Z",
    };
    const t2 = {
      id: "2",
      status: "pending" as const,
      priority: "high" as const,
      due_at: "2026-12-10T10:00:00.000Z",
      completed_at: null,
      updated_at: "2026-12-10T08:00:00.000Z",
    };
    const t3 = {
      id: "3",
      status: "pending" as const,
      priority: "medium" as const,
      due_at: "2026-12-10T09:00:00.000Z",
      completed_at: null,
      updated_at: "2026-12-10T08:00:00.000Z",
    };

    expect(sortTasksForTab([t1, t2, t3], "all_open").map((t) => t.id)).toEqual([
      "3",
      "2",
      "1",
    ]);

    const c1 = {
      ...t1,
      status: "completed" as const,
      completed_at: "2026-12-10T09:00:00.000Z",
    };
    const c2 = {
      ...t2,
      status: "completed" as const,
      completed_at: "2026-12-10T11:00:00.000Z",
    };
    expect(sortTasksForTab([c1, c2], "completed").map((t) => t.id)).toEqual([
      "2",
      "1",
    ]);
  });

  it("builds an inbox deep-link with prefilled draft when contact_id is set", () => {
    expect(
      buildTaskChatHref({
        contact_id: "contact-123",
        title: "Hello, aap kal aa re ho na?",
      }),
    ).toBe(
      "/inbox?contact=contact-123&draft=Hello%2C%20aap%20kal%20aa%20re%20ho%20na%3F",
    );
    expect(buildTaskChatHref({ contact_id: null, title: "Follow up" })).toBeNull();
  });
});
