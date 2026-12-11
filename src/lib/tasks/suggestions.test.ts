import { describe, expect, it } from "vitest";
import {
  addCustomSuggestion,
  combineSuggestions,
  CUSTOM_SUGGESTIONS_STORAGE_KEY,
  DEFAULT_FOLLOW_UP_SUGGESTIONS,
  FOLLOW_UP_TYPES,
  isKnownFollowUpType,
  normalizeCustomSuggestions,
  parseCustomSuggestionsRaw,
  removeCustomSuggestion,
} from "./suggestions";

describe("follow-up suggestions helpers", () => {
  it("provides default follow-up message suggestions and follow-up types", () => {
    expect(DEFAULT_FOLLOW_UP_SUGGESTIONS).toEqual([
      "Hello, aap kal aa re ho na?",
      "Hello, aap Ramdevra pahuch gye?",
      "Hello, Aapki baat huvi?",
    ]);
    expect(FOLLOW_UP_TYPES).toEqual([
      "Follow up for taxi",
      "Follow up for VIP darshan",
      "Follow up for stay",
    ]);
  });

  it("recognizes follow-up types case-insensitively", () => {
    expect(isKnownFollowUpType("follow up for taxi")).toBe(true);
    expect(isKnownFollowUpType("Follow up for VIP darshan")).toBe(true);
    expect(isKnownFollowUpType("Follow up for stay")).toBe(true);
    expect(isKnownFollowUpType("Some long legacy note")).toBe(false);
    expect(isKnownFollowUpType(null)).toBe(false);
  });

  it("normalizes and deduplicates custom suggestions against defaults", () => {
    const normalized = normalizeCustomSuggestions([
      "  Hello, aap kal aa re ho na?  ",
      "Hello, taxi driver details shared",
      "",
      42,
      "hello, taxi driver details shared",
      "  Confirm room check-in  ",
    ]);

    expect(normalized).toEqual([
      "Hello, taxi driver details shared",
      "Confirm room check-in",
    ]);
  });

  it("parses raw JSON safely and ignores corrupt payloads", () => {
    expect(parseCustomSuggestionsRaw("not-json")).toEqual([]);
    expect(parseCustomSuggestionsRaw('{"a":1}')).toEqual([]);
    expect(
      parseCustomSuggestionsRaw(JSON.stringify(["Custom ping", "  "])),
    ).toEqual(["Custom ping"]);
  });

  it("combines custom suggestions before defaults", () => {
    const combined = combineSuggestions(["Custom ping"]);
    expect(combined[0]).toEqual({ text: "Custom ping", isCustom: true });
    expect(combined.slice(1)).toEqual(
      DEFAULT_FOLLOW_UP_SUGGESTIONS.map((text) => ({ text, isCustom: false })),
    );
  });

  it("adds and removes custom suggestions using localStorage when window exists", () => {
    const store = new Map<string, string>();
    const dispatched: string[] = [];
    const origWindow = globalThis.window;

    Object.defineProperty(globalThis, "window", {
      value: {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => {
            store.set(k, v);
          },
        },
        dispatchEvent: (ev: Event) => {
          dispatched.push(ev.type);
          return true;
        },
      },
      configurable: true,
    });

    try {
      const added = addCustomSuggestion("  Hello, driver number bheju?  ");
      expect(added).toEqual({
        suggestions: ["Hello, driver number bheju?"],
        added: true,
        value: "Hello, driver number bheju?",
      });
      expect(JSON.parse(store.get(CUSTOM_SUGGESTIONS_STORAGE_KEY) ?? "[]")).toEqual([
        "Hello, driver number bheju?",
      ]);

      const dup = addCustomSuggestion("Hello, aap kal aa re ho na?");
      expect(dup.added).toBe(false);

      const afterRemove = removeCustomSuggestion("Hello, driver number bheju?");
      expect(afterRemove).toEqual([]);
      expect(dispatched.length).toBe(2);
    } finally {
      Object.defineProperty(globalThis, "window", {
        value: origWindow,
        configurable: true,
      });
    }
  });
});
