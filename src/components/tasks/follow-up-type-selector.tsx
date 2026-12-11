"use client";

import { useTranslations } from "next-intl";
import { FOLLOW_UP_TYPES } from "@/lib/tasks/suggestions";
import { SwipeableStrip } from "@/components/tasks/swipeable-strip";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

interface FollowUpTypeSelectorProps {
  value: string;
  onChange: (value: string) => void;
  showLabel?: boolean;
  className?: string;
}

export function FollowUpTypeSelector({
  value,
  onChange,
  showLabel = true,
  className,
}: FollowUpTypeSelectorProps) {
  const t = useTranslations("Tasks");
  const normalized = value.trim().toLowerCase();

  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      {showLabel && <Label>{t("form.followUpTypeLabel")}</Label>}
      <SwipeableStrip className="gap-1.5 pb-0.5">
        {FOLLOW_UP_TYPES.map((option) => {
          const isSelected = normalized === option.toLowerCase();
          return (
            <button
              key={option}
              type="button"
              onClick={() => onChange(isSelected ? "" : option)}
              aria-pressed={isSelected}
              className={cn(
                "shrink-0 snap-start rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors",
                isSelected
                  ? "border-primary/50 bg-primary/15 text-primary"
                  : "border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {option}
            </button>
          );
        })}
      </SwipeableStrip>
    </div>
  );
}
