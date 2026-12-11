"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslations } from "next-intl";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import {
  addCustomSuggestion,
  combineSuggestions,
  parseCustomSuggestionsRaw,
  readCustomSuggestionsRaw,
  removeCustomSuggestion,
  subscribeCustomSuggestions,
} from "@/lib/tasks/suggestions";
import { SwipeableStrip } from "@/components/tasks/swipeable-strip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface FollowUpSuggestionsProps {
  value: string;
  onSelect: (suggestion: string) => void;
  className?: string;
}

const serverRawSnapshot = (): string => "[]";

export function FollowUpSuggestions({
  value,
  onSelect,
  className,
}: FollowUpSuggestionsProps) {
  const t = useTranslations("Tasks");
  const rawCustom = useSyncExternalStore(
    subscribeCustomSuggestions,
    readCustomSuggestionsRaw,
    serverRawSnapshot,
  );
  const customSuggestions = useMemo(
    () => parseCustomSuggestionsRaw(rawCustom),
    [rawCustom],
  );
  const suggestions = useMemo(
    () => combineSuggestions(customSuggestions),
    [customSuggestions],
  );

  const [addingCustom, setAddingCustom] = useState(false);
  const [customDraft, setCustomDraft] = useState("");
  const customInputRef = useRef<HTMLInputElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (addingCustom) {
      customInputRef.current?.focus();
    }
  }, [addingCustom]);

  function handleSaveCustom() {
    const trimmed = customDraft.trim();
    if (!trimmed) {
      toast.error(t("form.customSuggestionRequired"));
      return;
    }

    const result = addCustomSuggestion(trimmed);
    setCustomDraft("");
    setAddingCustom(false);
    onSelect(result.value);
    window.requestAnimationFrame(() => {
      scrollerRef.current?.scrollTo({ left: 0, behavior: "smooth" });
    });
    if (result.added) {
      toast.success(t("form.customSuggestionAdded"));
    }
  }

  const trimmedValue = value.trim();

  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      <SwipeableStrip stripRef={scrollerRef} className="gap-3 py-0.5">
        {suggestions.map((item) => {
          const isSelected = trimmedValue === item.text;
          return (
            <div
              key={`${item.isCustom ? "custom" : "default"}:${item.text}`}
              className="inline-flex shrink-0 snap-start items-center gap-1"
            >
              <button
                type="button"
                onClick={() => onSelect(item.text)}
                className={cn(
                  "text-xs whitespace-nowrap transition-colors",
                  isSelected
                    ? "font-medium text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item.text}
              </button>
              {item.isCustom && (
                <button
                  type="button"
                  onClick={() => removeCustomSuggestion(item.text)}
                  aria-label={t("form.removeCustomSuggestion", {
                    suggestion: item.text,
                  })}
                  title={t("form.removeCustomSuggestion", {
                    suggestion: item.text,
                  })}
                  className="text-muted-foreground/70 transition-colors hover:text-destructive"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => setAddingCustom((prev) => !prev)}
          className={cn(
            "inline-flex shrink-0 snap-start items-center gap-1 text-xs whitespace-nowrap transition-colors",
            addingCustom
              ? "font-medium text-primary"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <Plus className="h-3 w-3" />
          {t("form.addCustomSuggestion")}
        </button>
      </SwipeableStrip>

      {addingCustom && (
        <div className="flex items-center gap-1.5">
          <Input
            ref={customInputRef}
            value={customDraft}
            onChange={(e) => setCustomDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleSaveCustom();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setAddingCustom(false);
                setCustomDraft("");
              }
            }}
            placeholder={t("form.customSuggestionPlaceholder")}
            maxLength={200}
            className="h-8 flex-1 text-xs"
          />
          <Button
            type="button"
            size="sm"
            onClick={handleSaveCustom}
            className="h-8 shrink-0 px-2.5 text-xs"
          >
            {t("form.saveCustomSuggestion")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setAddingCustom(false);
              setCustomDraft("");
            }}
            className="h-8 shrink-0 px-2 text-xs"
          >
            {t("form.cancel")}
          </Button>
        </div>
      )}
    </div>
  );
}
