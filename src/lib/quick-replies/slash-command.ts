import type { QuickReply } from "@/types";

/**
 * Extract the slash-command search query when the composer text starts with
 * `/` on its first line (matching WhatsApp Web's quick-reply trigger).
 * Returns `null` when the slash menu should not be active.
 */
export function extractSlashQuery(text: string): string | null {
  if (!text.startsWith("/") || text.includes("\n")) return null;
  return text.slice(1);
}

/**
 * Filter and rank quick replies for a slash query.
 * Title prefix matches rank first, followed by title substring matches,
 * followed by body/preview substring matches.
 */
export function filterQuickReplies(
  items: readonly QuickReply[],
  query: string,
): QuickReply[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...items];

  const titlePrefix: QuickReply[] = [];
  const titleMatch: QuickReply[] = [];
  const bodyMatch: QuickReply[] = [];

  for (const item of items) {
    const title = item.title.toLowerCase();
    const body = (
      item.kind === "interactive" && item.interactive_payload
        ? (item.interactive_payload.body ?? "")
        : (item.content_text ?? "")
    ).toLowerCase();

    if (title.startsWith(normalized)) {
      titlePrefix.push(item);
    } else if (title.includes(normalized)) {
      titleMatch.push(item);
    } else if (body.includes(normalized)) {
      bodyMatch.push(item);
    }
  }

  return [...titlePrefix, ...titleMatch, ...bodyMatch];
}
