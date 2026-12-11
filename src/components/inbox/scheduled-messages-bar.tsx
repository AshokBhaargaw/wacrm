"use client";

import { useState } from "react";
import {
  AlertCircle,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  Send,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { GatedButton } from "@/components/ui/gated-button";
import { useCan } from "@/hooks/use-can";
import type { ScheduledMessage } from "@/types";

interface ScheduledMessagesBarProps {
  items: ScheduledMessage[];
  busyIds: Set<string>;
  onSendNow: (item: ScheduledMessage) => void;
  onReschedule: (item: ScheduledMessage) => void;
  onCancel: (item: ScheduledMessage) => void;
}

function formatScheduledPreview(
  item: ScheduledMessage,
  t: ReturnType<typeof useTranslations>,
): string {
  if (item.message_type === "template") {
    const body = item.content_text?.trim();
    return body
      ? `${item.template_name ?? t("templateFallback")}: ${body}`
      : `[${item.template_name ?? t("templateFallback")}]`;
  }
  if (item.content_text?.trim()) {
    return item.content_text.trim();
  }
  return `[${item.message_type}]`;
}

export function ScheduledMessagesBar({
  items,
  busyIds,
  onSendNow,
  onReschedule,
  onCancel,
}: ScheduledMessagesBarProps) {
  const t = useTranslations("Inbox.scheduled");
  const tGate = useTranslations("GatedButton");
  const locale = useLocale();
  const canSend = useCan("send-messages");
  const [expanded, setExpanded] = useState(false);

  if (items.length === 0) return null;

  return (
    <div className="border-t border-border bg-card/80 px-4 py-2">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between text-left text-xs font-medium text-foreground"
      >
        <span className="flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5 text-primary" />
          {t("queueHeader", { count: items.length })}
        </span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
        ) : (
          <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
        )}
      </button>

      {expanded ? (
        <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto pr-1">
          {items.map((item) => {
            const isBusy = busyIds.has(item.id) || item.status === "processing";
            const isFailed = item.status === "failed";
            const formattedTime = new Date(item.scheduled_at).toLocaleString(
              locale,
              {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              },
            );

            return (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/50 px-3 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {isFailed ? (
                      <Badge
                        variant="destructive"
                        className="h-4 px-1.5 text-[10px]"
                      >
                        <AlertCircle className="mr-1 h-2.5 w-2.5" />
                        {t("statusFailed")}
                      </Badge>
                    ) : item.status === "processing" ? (
                      <Badge
                        variant="secondary"
                        className="h-4 px-1.5 text-[10px]"
                      >
                        <Loader2 className="mr-1 h-2.5 w-2.5 animate-spin" />
                        {t("statusSending")}
                      </Badge>
                    ) : (
                      <Badge
                        variant="outline"
                        className="h-4 border-primary/30 bg-primary/10 px-1.5 text-[10px] text-primary"
                      >
                        {formattedTime}
                      </Badge>
                    )}
                    {item.message_type === "template" ? (
                      <span className="text-[10px] font-medium uppercase text-muted-foreground">
                        {t("templateBadge")}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-foreground">
                    {formatScheduledPreview(item, t)}
                  </p>
                  {isFailed && item.error_message ? (
                    <p className="truncate text-[10px] text-destructive">
                      {item.error_message}
                    </p>
                  ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <GatedButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    canAct={canSend}
                    gateReason={tGate("reasons.sendMessages")}
                    disabled={isBusy}
                    title={t("sendNow")}
                    onClick={() => onSendNow(item)}
                    className="h-7 w-7 p-0 text-muted-foreground hover:text-primary"
                  >
                    {isBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                  </GatedButton>

                  <GatedButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    canAct={canSend}
                    gateReason={tGate("reasons.sendMessages")}
                    disabled={isBusy}
                    title={t("reschedule")}
                    onClick={() => onReschedule(item)}
                    className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                  >
                    <CalendarClock className="h-3.5 w-3.5" />
                  </GatedButton>

                  <GatedButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    canAct={canSend}
                    gateReason={tGate("reasons.sendMessages")}
                    disabled={isBusy}
                    title={t("cancelScheduled")}
                    onClick={() => onCancel(item)}
                    className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                  >
                    <X className="h-3.5 w-3.5" />
                  </GatedButton>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
