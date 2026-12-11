"use client";

import { useEffect, useState } from "react";
import {
  computeQuickDueDate,
  fromLocalDateTimeInputs,
  toLocalDateTimeInputs,
  type QuickDuePreset,
} from "@/lib/tasks/time";
import { TASK_PRIORITIES, TASK_TYPES } from "@/lib/tasks/validation";
import type { Contact, Task, TaskPriority, TaskType } from "@/types";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, User } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { contactHandle } from "@/lib/whatsapp/wa-identity";

interface TaskFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task: Task | null;
  defaultContact?: Contact | null;
  onSaved: (task: Task) => void;
}

const QUICK_PRESETS: readonly QuickDuePreset[] = [
  "30m",
  "1h",
  "3h",
  "tomorrow_9am",
  "in_3_days",
] as const;

export function TaskFormDialog({
  open,
  onOpenChange,
  task,
  defaultContact = null,
  onSaved,
}: TaskFormDialogProps) {
  const t = useTranslations("Tasks");
  const isEdit = Boolean(task);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [taskType, setTaskType] = useState<TaskType>("follow_up");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [activePreset, setActivePreset] = useState<QuickDuePreset | null>("1h");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (task) {
      setTitle(task.title);
      setDescription(task.description ?? "");
      setTaskType(task.task_type);
      setPriority(task.priority);
      const local = toLocalDateTimeInputs(task.due_at);
      setDueDate(local.date);
      setDueTime(local.time);
      setActivePreset(null);
    } else {
      setTitle("");
      setDescription("");
      setTaskType("follow_up");
      setPriority("medium");
      const local = toLocalDateTimeInputs(computeQuickDueDate("1h"));
      setDueDate(local.date);
      setDueTime(local.time);
      setActivePreset("1h");
    }
  }, [open, task]);

  function applyQuickPreset(preset: QuickDuePreset) {
    const local = toLocalDateTimeInputs(computeQuickDueDate(preset));
    setDueDate(local.date);
    setDueTime(local.time);
    setActivePreset(preset);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      toast.error(t("form.titleRequired"));
      return;
    }

    const dueAtIso = fromLocalDateTimeInputs(dueDate, dueTime);
    if (!dueAtIso) {
      toast.error(t("form.dueAtRequired"));
      return;
    }

    setSaving(true);
    try {
      const url = task ? `/api/tasks/${task.id}` : "/api/tasks";
      const method = task ? "PATCH" : "POST";
      const payload: Record<string, unknown> = {
        title: trimmedTitle,
        description: description.trim() || null,
        task_type: taskType,
        priority,
        due_at: dueAtIso,
      };
      if (!task && defaultContact?.id) {
        payload.contact_id = defaultContact.id;
      }

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = (await res.json().catch(() => null)) as {
        task?: Task;
        error?: string;
      } | null;

      if (!res.ok || !json?.task) {
        toast.error(json?.error ?? t("form.saveFailed"));
        return;
      }

      toast.success(task ? t("form.updated") : t("form.created"));
      onSaved(json.task);
      onOpenChange(false);
    } catch {
      toast.error(t("form.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const linkedContact = task?.contact ?? defaultContact;
  const linkedContactLabel = linkedContact
    ? linkedContact.name?.trim() ||
      contactHandle(linkedContact) ||
      linkedContact.phone ||
      null
    : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? t("form.editTitle") : t("form.createTitle")}
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {linkedContactLabel && (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <User className="h-3.5 w-3.5 shrink-0 text-primary" />
              <span>{t("form.linkedContact")}</span>
              <span className="truncate font-medium text-foreground">
                {linkedContactLabel}
              </span>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="task-form-title">{t("form.titleLabel")}</Label>
            <Input
              id="task-form-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t(`form.placeholders.${taskType}`)}
              maxLength={200}
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label>{t("form.typeLabel")}</Label>
            <div className="flex flex-wrap gap-1.5">
              {TASK_TYPES.map((typeOption) => (
                <button
                  key={typeOption}
                  type="button"
                  onClick={() => setTaskType(typeOption)}
                  className={cn(
                    "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                    taskType === typeOption
                      ? "border-primary/50 bg-primary/15 text-primary"
                      : "border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {t(`types.${typeOption}`)}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>{t("form.priorityLabel")}</Label>
            <div className="flex flex-wrap gap-1.5">
              {TASK_PRIORITIES.map((priorityOption) => (
                <button
                  key={priorityOption}
                  type="button"
                  onClick={() => setPriority(priorityOption)}
                  className={cn(
                    "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                    priority === priorityOption
                      ? "border-primary/50 bg-primary/15 text-primary"
                      : "border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {t(`priorities.${priorityOption}`)}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label>{t("form.dueLabel")}</Label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyQuickPreset(preset)}
                  className={cn(
                    "rounded-md border px-2 py-1 text-xs font-medium transition-colors",
                    activePreset === preset
                      ? "border-primary/50 bg-primary/15 text-primary"
                      : "border-border bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {t(`form.quickDue.${preset}`)}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => {
                  setDueDate(e.target.value);
                  setActivePreset(null);
                }}
                aria-label={t("form.dateLabel")}
                required
              />
              <Input
                type="time"
                value={dueTime}
                onChange={(e) => {
                  setDueTime(e.target.value);
                  setActivePreset(null);
                }}
                aria-label={t("form.timeLabel")}
                required
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="task-form-description">
              {t("form.descriptionLabel")}
            </Label>
            <Textarea
              id="task-form-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("form.descriptionPlaceholder")}
              rows={2}
              maxLength={2000}
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              {t("form.cancel")}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {isEdit ? t("form.saveChanges") : t("form.createButton")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
