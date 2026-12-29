import { describe, expect, it } from "vitest";
import type { QuickReply } from "@/types";
import { extractSlashQuery, filterQuickReplies } from "./slash-command";

function makeQuickReply(overrides: Partial<QuickReply>): QuickReply {
  return {
    id: overrides.id ?? "qr-1",
    account_id: "acc-1",
    user_id: "user-1",
    title: overrides.title ?? "Hello",
    kind: overrides.kind ?? "text",
    content_text: overrides.content_text ?? "Welcome!",
    interactive_payload: overrides.interactive_payload ?? null,
    created_at: "2026-12-29T00:00:00Z",
    updated_at: "2026-12-29T00:00:00Z",
  };
}

describe("extractSlashQuery", () => {
  it("returns empty string on bare slash and query after slash", () => {
    expect(extractSlashQuery("/")).toBe("");
    expect(extractSlashQuery("/hello")).toBe("hello");
    expect(extractSlashQuery("/thank you")).toBe("thank you");
  });

  it("returns null for non-slash text or multiline text", () => {
    expect(extractSlashQuery("")).toBeNull();
    expect(extractSlashQuery("hello /world")).toBeNull();
    expect(extractSlashQuery("/hello\nworld")).toBeNull();
  });
});

describe("filterQuickReplies", () => {
  const hello = makeQuickReply({
    id: "1",
    title: "Hello",
    content_text: "Welcome to Ramdevraa.in",
  });
  const thankYou = makeQuickReply({
    id: "2",
    title: "ThankYou",
    content_text: "Thanks for reaching out!",
  });
  const location = makeQuickReply({
    id: "3",
    title: "Directions",
    content_text: "Say hello at the front desk",
  });

  it("returns all items for empty query", () => {
    expect(filterQuickReplies([hello, thankYou, location], "")).toEqual([
      hello,
      thankYou,
      location,
    ]);
  });

  it("ranks title prefix > title substring > body match", () => {
    const sayHello = makeQuickReply({
      id: "4",
      title: "SayHello",
      content_text: "Hi there",
    });

    const result = filterQuickReplies([location, sayHello, hello, thankYou], "hello");
    expect(result.map((r) => r.id)).toEqual(["1", "4", "3"]);
  });

  it("returns empty array when nothing matches", () => {
    expect(filterQuickReplies([hello, thankYou], "zzzz")).toEqual([]);
  });
});
