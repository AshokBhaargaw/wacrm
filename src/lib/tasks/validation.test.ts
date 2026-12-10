import { describe, expect, it } from "vitest";
import {
  validateCreateTaskInput,
  validateUpdateTaskInput,
} from "./validation";

describe("task input validation", () => {
  it("validates a minimal create payload with defaults", () => {
    const res = validateCreateTaskInput({
      title: "  Follow up with Priya  ",
      due_at: "2026-12-10T15:00:00Z",
    });

    expect(res).toEqual({
      ok: true,
      data: {
        title: "Follow up with Priya",
        description: null,
        task_type: "follow_up",
        priority: "medium",
        due_at: "2026-12-10T15:00:00.000Z",
        contact_id: null,
        assigned_to: null,
      },
    });
  });

  it("rejects empty title, invalid due_at, invalid type, and bad UUIDs", () => {
    expect(validateCreateTaskInput({ title: "   ", due_at: "2026-12-10T15:00:00Z" })).toMatchObject({
      ok: false,
      errorKey: "tasks.titleRequired",
    });

    expect(validateCreateTaskInput({ title: "Ping client", due_at: "not-a-date" })).toMatchObject({
      ok: false,
      errorKey: "tasks.dueAtRequired",
    });

    expect(
      validateCreateTaskInput({
        title: "Ping client",
        due_at: "2026-12-10T15:00:00Z",
        task_type: "whatsapp_blast",
      }),
    ).toMatchObject({
      ok: false,
      errorKey: "tasks.invalidType",
    });

    expect(
      validateCreateTaskInput({
        title: "Ping client",
        due_at: "2026-12-10T15:00:00Z",
        contact_id: "bad-uuid",
      }),
    ).toMatchObject({
      ok: false,
      errorKey: "tasks.invalidContact",
    });
  });

  it("sets and clears completed_at when status changes", () => {
    const fixedNow = new Date("2026-12-10T12:00:00.000Z");

    expect(validateUpdateTaskInput({ status: "completed" }, fixedNow)).toEqual({
      ok: true,
      data: {
        status: "completed",
        completed_at: "2026-12-10T12:00:00.000Z",
      },
    });

    expect(validateUpdateTaskInput({ status: "pending" }, fixedNow)).toEqual({
      ok: true,
      data: {
        status: "pending",
        completed_at: null,
      },
    });
  });
});
