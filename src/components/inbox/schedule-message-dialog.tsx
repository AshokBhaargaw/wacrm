"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CalendarClock,
  CheckSquare,
  Clock,
  Loader2,
  TriangleAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { isScheduleOutside24hWindow } from "@/lib/whatsapp/schedule-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ScheduleMessageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  confirmLabel?: string;
  previewText?: string;
  initialScheduledAt?: string | null;
  /** When set (e.g. non-template message), warn if the chosen time is after the 24h window closes. */
  sessionExpiresAt?: Date | null;
  /** Also warn after 24h from now when no session timestamp exists (for non-template messages). */
  warnAfter24h?: boolean;
  onConfirm: (scheduledAtIso: string) => Promise<boolean | void> | boolean | void;
  /** Optional handler to save the message as a follow-up task instead when outside the 24h window. */
  onSaveAsFollowUp?: (
    scheduledAtIso: string,
  ) => Promise<boolean | void> | boolean | void;
}

function toLocalDateTimeValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultDateTimeValue(initial?: string | null): string {
  if (initial) {
    const parsed = new Date(initial);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > Date.now()) {
      return toLocalDateTimeValue(parsed);
    }
  }
  const d = new Date(Date.now() + 5 * 60 * 1000);
  d.setSeconds(0, 0);
  return toLocalDateTimeValue(d);
}

function formatCountdown(target: Date): string {
  const diffMin = Math.max(1, Math.round((target.getTime() - Date.now()) / 60_000));
  if (diffMin < 60) return `${diffMin}m`;
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hours < 24) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

export function ScheduleMessageDialog({
  open,
  onOpenChange,
  title,
  confirmLabel,
  previewText,
  initialScheduledAt,
  sessionExpiresAt,
  warnAfter24h = false,
  onConfirm,
  onSaveAsFollowUp,
}: ScheduleMessageDialogProps) {
  const t = useTranslations("Inbox.scheduled");
  const [value, setValue] = useState("");
  const [referenceNowMs, setReferenceNowMs] = useState<number>(0);
  const [savingAction, setSavingAction] = useState<
    "schedule" | "follow_up" | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const submitting = savingAction !== null;

  useEffect(() => {
    if (!open) return;
    setValue(defaultDateTimeValue(initialScheduledAt));
    setReferenceNowMs(Date.now());
    setError(null);
    setSavingAction(null);
  }, [open, initialScheduledAt]);

  const parsedDate = useMemo(() => {
    if (!value) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }, [value]);

  const outside24hWindow = useMemo(
    () =>
      isScheduleOutside24hWindow({
        target: parsedDate,
        sessionExpiresAt,
        warnAfter24h,
        nowMs: referenceNowMs || undefined,
      }),
    [parsedDate, sessionExpiresAt, warnAfter24h, referenceNowMs],
  );

  const runAction = async (
    action: "schedule" | "follow_up",
    target: Date | null,
    handler: (scheduledAtIso: string) => Promise<boolean | void> | boolean | void,
  ) => {
    if (submitting) return;
    if (!target || target.getTime() <= Date.now()) {
      setError(t("mustBeFuture"));
      return;
    }

    setSavingAction(action);
    setError(null);
    try {
      const ok = await handler(target.toISOString());
      if (ok !== false) {
        onOpenChange(false);
      }
    } finally {
      setSavingAction(null);
    }
  };

  const applyPreset = (target: Date) => {
    if (submitting) return;
    const nowMs = Date.now();
    setValue(toLocalDateTimeValue(target));
    setReferenceNowMs(nowMs);
    setError(null);

    if (
      onSaveAsFollowUp &&
      isScheduleOutside24hWindow({
        target,
        sessionExpiresAt,
        warnAfter24h,
        nowMs,
      })
    ) {
      return;
    }

    void runAction("schedule", target, onConfirm);
  };

  const setInMinutes = (minutes: number) => {
    applyPreset(new Date(Date.now() + minutes * 60 * 1000));
  };

  const setTomorrowMorning = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    applyPreset(d);
  };

  const handleConfirm = () => runAction("schedule", parsedDate, onConfirm);

  const handleSaveAsFollowUp = () => {
    if (!onSaveAsFollowUp) return;
    void runAction("follow_up", parsedDate, onSaveAsFollowUp);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-popover sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-popover-foreground">
            <CalendarClock className="h-4 w-4 text-primary" />
            {title ?? t("dialogTitle")}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            {t("dialogDescription")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {previewText ? (
            <div className="rounded-lg border border-border bg-background/60 p-3">
              <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                {t("messagePreview")}
              </p>
              <p className="line-clamp-3 whitespace-pre-wrap text-sm text-popover-foreground">
                {previewText}
              </p>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">
              {t("quickPresets")}
            </Label>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => setInMinutes(1)}
                className="h-7 text-xs"
              >
                {t("preset1m")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => setInMinutes(15)}
                className="h-7 text-xs"
              >
                {t("preset15m")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => setInMinutes(60)}
                className="h-7 text-xs"
              >
                {t("preset1h")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={setTomorrowMorning}
                className="h-7 text-xs"
              >
                {t("presetTomorrow9am")}
              </Button>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="schedule-datetime" className="text-xs text-popover-foreground">
              {t("sendAtLabel")}
            </Label>
            <Input
              id="schedule-datetime"
              type="datetime-local"
              value={value}
              min={toLocalDateTimeValue(new Date())}
              onChange={(e) => {
                setValue(e.target.value);
                setReferenceNowMs(Date.now());
                setError(null);
              }}
              className="border-border bg-muted text-foreground"
            />
            {error ? (
              <p className="text-xs text-destructive">{error}</p>
            ) : parsedDate && parsedDate.getTime() > Date.now() ? (
              <p className="text-xs text-muted-foreground">
                {t("sendsIn", { duration: formatCountdown(parsedDate) })}
              </p>
            ) : null}
          </div>

          {outside24hWindow ? (
            <div className="space-y-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
              <div className="flex items-start gap-2">
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div className="space-y-1">
                  <p>{t("windowExpiryWarning")}</p>
                  {onSaveAsFollowUp ? (
                    <p className="text-amber-200/90">
                      {t("followUpSuggestionHint")}
                    </p>
                  ) : null}
                </div>
              </div>
              {onSaveAsFollowUp ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={submitting || !value}
                  onClick={handleSaveAsFollowUp}
                  className="h-8 w-full border-amber-500/40 bg-amber-500/15 text-xs font-medium text-amber-200 hover:bg-amber-500/25 hover:text-amber-100"
                >
                  {savingAction === "follow_up" ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckSquare className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {t("saveAsFollowUp")}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            {t("cancel")}
          </Button>
          <Button
            type="button"
            onClick={handleConfirm}
            disabled={submitting || !value}
            className="bg-primary text-primary-foreground hover:bg-primary/90"
          >
            {savingAction === "schedule" ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Clock className="mr-1.5 h-4 w-4" />
            )}
            {confirmLabel ?? t("confirmSchedule")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
