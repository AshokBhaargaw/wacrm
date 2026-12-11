"use client";

import { useEffect, useState } from "react";
import {
  computeQuickDueDate,
  fromLocalDateTimeInputs,
  toLocalDateTimeInputs,
  type QuickDuePreset,
} from "@/lib/tasks/time";
import { TASK_PRIORITIES, TASK_TYPES } from "@/lib/tasks/validation";
import type { Task, TaskPriority, TaskType } from "@/types";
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
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

interface TaskFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task: Task | null;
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
  onSaved,
}: TaskFormDialogProps) {
  const t = useTranslations("Tasks");

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [taskType, setTaskType] = useState<TaskType>("follow_up");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [activePreset, setActivePreset] = useState<QuickDuePreset | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !task) return;
    setTitle(task.title);
    setDescription(task.description ?? "");
    setTaskType(task.task_type);
    setPriority(task.priority);
    const local = toLocalDateTimeInputs(task.due_at);
    setDueDate(local.date);
    setDueTime(local.time);
    setActivePreset(null);
  }, [open, task]);

  function applyQuickPreset(preset: QuickDuePreset) {
    const local = toLocalDateTimeInputs(computeQuickDueDate(preset));
    setDueDate(local.date);
    setDueTime(local.time);
    setActivePreset(preset);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!task) return;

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
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: trimmedTitle,
          description: description.trim() || null,
          task_type: taskType,
          priority,
          due_at: dueAtIso,
        }),
      });

      const json = (await res.json().catch(() => null)) as {
        task?: Task;
        error?: string;
      } | null;

      if (!res.ok || !json?.task) {
        toast.error(json?.error ?? t("form.saveFailed"));
        return;
      }

      toast.success(t("form.updated"));
      onSaved(json.task);
      onOpenChange(false);
    } catch {
      toast.error(t("form.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("form.editTitle")}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="edit-task-title">{t("form.titleLabel")}</Label>
            <Input
              id="edit-task-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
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
            <Label htmlFor="edit-task-description">
              {t("form.descriptionLabel")}
            </Label>
            <Textarea
              id="edit-task-description"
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
              {t("form.saveChanges")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
