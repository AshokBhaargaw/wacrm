import { describe, expect, it } from "vitest";
import { notificationText } from "./notification-text";

describe("notificationText", () => {
  it("localizes task_due notifications using taskTitle or fallback title", () => {
    const t = ((key: string, values?: Record<string, string>) => {
      if (key === "taskDueTitle") return `Task due: ${values?.title}`;
      return key;
    }) as never;

    expect(
      notificationText(
        {
          type: "task_due",
          title: "Task due: Follow up",
          body: "Ada · Send quote",
        },
        { taskTitle: "Follow up with Ada" },
        t,
      ),
    ).toEqual({
      title: "Task due: Follow up with Ada",
      body: "Ada · Send quote",
    });

    expect(
      notificationText(
        {
          type: "task_due",
          title: "Task due: Call client",
          body: "Scheduled reminder is due now",
        },
        {},
        t,
      ),
    ).toEqual({
      title: "Task due: Call client",
      body: "Scheduled reminder is due now",
    });
  });
});
