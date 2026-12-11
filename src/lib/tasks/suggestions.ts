export const DEFAULT_FOLLOW_UP_SUGGESTIONS: readonly string[] = [
  "Hello, aap kal aa re ho na?",
  "Hello, aap Ramdevra pahuch gye?",
  "Hello, Aapki baat huvi?",
];

export const TASK_SUGGESTIONS = DEFAULT_FOLLOW_UP_SUGGESTIONS;

export const FOLLOW_UP_TYPES: readonly string[] = [
  "Follow up for taxi",
  "Follow up for VIP darshan",
  "Follow up for stay",
];

export const CUSTOM_SUGGESTIONS_STORAGE_KEY = "wacrm:follow-up-suggestions";
export const CUSTOM_SUGGESTIONS_CHANGE_EVENT =
  "wacrm:follow-up-suggestions-change";

export function isKnownFollowUpType(value: string | null | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return FOLLOW_UP_TYPES.some((item) => item.toLowerCase() === normalized);
}

export function normalizeCustomSuggestions(
  items: readonly unknown[],
  defaults: readonly string[] = DEFAULT_FOLLOW_UP_SUGGESTIONS,
): string[] {
  const seen = new Set(defaults.map((item) => item.trim().toLowerCase()));
  const result: string[] = [];

  for (const item of items) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }

  return result;
}

export function parseCustomSuggestionsRaw(
  raw: string | null | undefined,
  defaults: readonly string[] = DEFAULT_FOLLOW_UP_SUGGESTIONS,
): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return normalizeCustomSuggestions(parsed, defaults);
  } catch {
    return [];
  }
}

export function readCustomSuggestionsRaw(): string {
  if (typeof window === "undefined") return "[]";
  try {
    return window.localStorage.getItem(CUSTOM_SUGGESTIONS_STORAGE_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

export function readCustomSuggestions(): string[] {
  return parseCustomSuggestionsRaw(readCustomSuggestionsRaw());
}

function writeCustomSuggestions(items: readonly string[]): string[] {
  const normalized = normalizeCustomSuggestions(items);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        CUSTOM_SUGGESTIONS_STORAGE_KEY,
        JSON.stringify(normalized),
      );
      window.dispatchEvent(new Event(CUSTOM_SUGGESTIONS_CHANGE_EVENT));
    } catch {
      // localStorage can throw in private-browsing / sandboxed contexts.
    }
  }
  return normalized;
}

export function addCustomSuggestion(raw: string): {
  suggestions: string[];
  added: boolean;
  value: string;
} {
  const trimmed = raw.trim();
  const current = readCustomSuggestions();
  if (!trimmed) {
    return { suggestions: current, added: false, value: "" };
  }

  const key = trimmed.toLowerCase();
  const existsInDefaults = DEFAULT_FOLLOW_UP_SUGGESTIONS.some(
    (item) => item.trim().toLowerCase() === key,
  );
  const existingCustom = current.find(
    (item) => item.trim().toLowerCase() === key,
  );

  if (existsInDefaults || existingCustom) {
    return {
      suggestions: current,
      added: false,
      value: existingCustom ?? trimmed,
    };
  }

  const next = writeCustomSuggestions([trimmed, ...current]);
  return { suggestions: next, added: true, value: trimmed };
}

export function removeCustomSuggestion(target: string): string[] {
  const key = target.trim().toLowerCase();
  const current = readCustomSuggestions();
  const next = current.filter((item) => item.trim().toLowerCase() !== key);
  return writeCustomSuggestions(next);
}

export function combineSuggestions(
  custom: readonly string[],
  defaults: readonly string[] = DEFAULT_FOLLOW_UP_SUGGESTIONS,
): Array<{ text: string; isCustom: boolean }> {
  const normalizedCustom = normalizeCustomSuggestions(custom, defaults);
  return [
    ...normalizedCustom.map((text) => ({ text, isCustom: true })),
    ...defaults.map((text) => ({ text, isCustom: false })),
  ];
}

export function subscribeCustomSuggestions(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === CUSTOM_SUGGESTIONS_STORAGE_KEY) {
      onChange();
    }
  };
  window.addEventListener(CUSTOM_SUGGESTIONS_CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CUSTOM_SUGGESTIONS_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
