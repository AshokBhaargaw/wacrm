"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarClock, Clock, Loader2, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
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
  onConfirm: (scheduledAtIso: string) => Promise<boolean | void> | boolean | void;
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
  onConfirm,
}: ScheduleMessageDialogProps) {
  const t = useTranslations("Inbox.scheduled");
  const [value, setValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setValue(defaultDateTimeValue(initialScheduledAt));
    setError(null);
    setSubmitting(false);
  }, [open, initialScheduledAt]);

  const parsedDate = useMemo(() => {
    if (!value) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }, [value]);

  const outside24hWindow = useMemo(() => {
    if (!sessionExpiresAt || !parsedDate) return false;
    return parsedDate.getTime() >= sessionExpiresAt.getTime();
  }, [sessionExpiresAt, parsedDate]);

  const submitScheduledDate = async (target: Date | null) => {
    if (submitting) return;
    if (!target || target.getTime() <= Date.now()) {
      setError(t("mustBeFuture"));
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const ok = await onConfirm(target.toISOString());
      if (ok !== false) {
        onOpenChange(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const applyPreset = (target: Date) => {
    if (submitting) return;
    setValue(toLocalDateTimeValue(target));
    setError(null);
    void submitScheduledDate(target);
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

  const handleConfirm = () => submitScheduledDate(parsedDate);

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
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-300">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{t("windowExpiryWarning")}</span>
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
            {submitting ? (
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
