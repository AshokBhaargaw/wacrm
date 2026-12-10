"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { contactSearchFilter } from "@/lib/contacts/search-filter";
import {
  CONTACT_PICKER_LIMIT,
  withSelectedContact,
} from "@/lib/contacts/contact-picker";
import {
  computeQuickDueDate,
  fromLocalDateTimeInputs,
  toLocalDateTimeInputs,
  type QuickDuePreset,
} from "@/lib/tasks/time";
import { TASK_PRIORITIES, TASK_TYPES } from "@/lib/tasks/validation";
import type {
  AccountMember,
  Contact,
  Task,
  TaskPriority,
  TaskType,
} from "@/types";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CalendarClock,
  Loader2,
  MessageSquareText,
  MoreHorizontal,
  Phone,
  RefreshCw,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

interface TaskFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task?: Task | null;
  members: AccountMember[];
  onSaved: (task: Task) => void;
}

const TYPE_ICONS: Record<TaskType, typeof RefreshCw> = {
  follow_up: RefreshCw,
  message: MessageSquareText,
  call: Phone,
  meeting: Users,
  other: MoreHorizontal,
};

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
  members,
  onSaved,
}: TaskFormDialogProps) {
  const t = useTranslations("Tasks.form");
  const tTypes = useTranslations("Tasks.types");
  const tPriorities = useTranslations("Tasks.priorities");
  const supabase = createClient();
  const { accountId, user } = useAuth();
  const isEdit = !!task;

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [taskType, setTaskType] = useState<TaskType>("follow_up");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [assignedTo, setAssignedTo] = useState<string>("");
  const [contactId, setContactId] = useState<string>("");

  const [contactSearch, setContactSearch] = useState("");
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [pickedContact, setPickedContact] = useState<Contact | null>(null);
  const contactSearchSeq = useRef(0);

  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setContactSearch("");
    if (task) {
      setTitle(task.title);
      setDescription(task.description ?? "");
      setTaskType(task.task_type);
      setPriority(task.priority);
      const local = toLocalDateTimeInputs(task.due_at);
      setDueDate(local.date);
      setDueTime(local.time);
      setAssignedTo(task.assigned_to ?? "");
      setContactId(task.contact_id ?? "");
      setPickedContact(task.contact ?? null);
    } else {
      setTitle("");
      setDescription("");
      setTaskType("follow_up");
      setPriority("medium");
      const defaultDue = computeQuickDueDate("1h");
      const local = toLocalDateTimeInputs(defaultDue);
      setDueDate(local.date);
      setDueTime(local.time);
      setAssignedTo(user?.id ?? "");
      setContactId("");
      setPickedContact(null);
    }
  }, [open, task, user?.id]);

  useEffect(() => {
    if (!open || !accountId) return;
    const seq = ++contactSearchSeq.current;
    const timer = setTimeout(
      async () => {
        let query = supabase
          .from("contacts")
          .select("*")
          .eq("account_id", accountId)
          .order("name")
          .limit(CONTACT_PICKER_LIMIT);
        const filter = contactSearchFilter(contactSearch);
        if (filter) query = query.or(filter);
        const { data, error } = await query;
        if (seq !== contactSearchSeq.current || error) return;
        setContacts((data ?? []) as Contact[]);
      },
      contactSearch ? 250 : 0,
    );
    return () => clearTimeout(timer);
  }, [open, accountId, contactSearch, supabase]);

  function applyQuickPreset(preset: QuickDuePreset) {
    const target = computeQuickDueDate(preset);
    const local = toLocalDateTimeInputs(target);
    setDueDate(local.date);
    setDueTime(local.time);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      toast.error(t("titleRequired"));
      return;
    }

    const dueAtIso = fromLocalDateTimeInputs(dueDate, dueTime);
    if (!dueAtIso) {
      toast.error(t("dueAtRequired"));
      return;
    }

    setSaving(true);
    try {
      const payload = {
        title: trimmedTitle,
        description: description.trim() || null,
        task_type: taskType,
        priority,
        due_at: dueAtIso,
        contact_id: contactId || null,
        assigned_to: assignedTo || null,
      };

      const res = await fetch(isEdit ? `/api/tasks/${task.id}` : "/api/tasks", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = (await res.json().catch(() => null)) as {
        task?: Task;
        error?: string;
      } | null;

      if (!res.ok || !json?.task) {
        toast.error(json?.error ?? t("saveFailed"));
        return;
      }

      toast.success(isEdit ? t("updated") : t("created"));
      onSaved(json.task);
      onOpenChange(false);
    } catch {
      toast.error(t("saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const contactOptions = withSelectedContact(contacts, pickedContact);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? t("editTitle") : t("createTitle")}
          </DialogTitle>
          <DialogDescription>{t("subtitle")}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Task type selector */}
          <div className="space-y-1.5">
            <Label>{t("typeLabel")}</Label>
            <div className="flex flex-wrap gap-1.5">
              {TASK_TYPES.map((type) => {
                const Icon = TYPE_ICONS[type];
                const active = taskType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setTaskType(type)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                      active
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tTypes(type)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Title */}
          <div className="space-y-1.5">
            <Label htmlFor="task-title">{t("titleLabel")}</Label>
            <Input
              id="task-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t(`placeholders.${taskType}`)}
              maxLength={200}
              required
            />
          </div>

          {/* Time scheduling */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="flex items-center gap-1.5">
                <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
                {t("dueLabel")}
              </Label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyQuickPreset(preset)}
                  className="rounded-md border border-border bg-muted/50 px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  {t(`quickDue.${preset}`)}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label htmlFor="task-due-date" className="text-xs text-muted-foreground">
                  {t("dateLabel")}
                </Label>
                <Input
                  id="task-due-date"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="task-due-time" className="text-xs text-muted-foreground">
                  {t("timeLabel")}
                </Label>
                <Input
                  id="task-due-time"
                  type="time"
                  value={dueTime}
                  onChange={(e) => setDueTime(e.target.value)}
                  required
                />
              </div>
            </div>
          </div>

          {/* Priority & Assignee */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="task-priority">{t("priorityLabel")}</Label>
              <Select
                value={priority}
                onValueChange={(val) => {
                  if (val) setPriority(val as TaskPriority);
                }}
              >
                <SelectTrigger id="task-priority" className="w-full">
                  <SelectValue>{tPriorities(priority)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {TASK_PRIORITIES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {tPriorities(p)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-assignee">{t("assigneeLabel")}</Label>
              <Select
                value={assignedTo || "__unassigned__"}
                onValueChange={(val) =>
                  setAssignedTo(val === "__unassigned__" || !val ? "" : val)
                }
              >
                <SelectTrigger id="task-assignee" className="w-full">
                  <SelectValue>
                    {assignedTo
                      ? (members.find((m) => m.user_id === assignedTo)
                          ?.full_name || t("unassigned"))
                      : t("unassigned")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__unassigned__">
                    {t("unassigned")}
                  </SelectItem>
                  {members.map((member) => (
                    <SelectItem key={member.user_id} value={member.user_id}>
                      {member.full_name || member.email || member.user_id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Optional CRM contact link */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="task-contact-search">{t("contactLabel")}</Label>
              {contactId && (
                <button
                  type="button"
                  onClick={() => {
                    setContactId("");
                    setPickedContact(null);
                  }}
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                  {t("clearContact")}
                </button>
              )}
            </div>
            <Input
              id="task-contact-search"
              value={contactSearch}
              onChange={(e) => setContactSearch(e.target.value)}
              placeholder={t("contactSearchPlaceholder")}
            />
            <Select
              value={contactId || "__none__"}
              onValueChange={(val) => {
                if (!val || val === "__none__") {
                  setContactId("");
                  setPickedContact(null);
                } else {
                  setContactId(val);
                  const found =
                    contactOptions.find((c) => c.id === val) ?? null;
                  setPickedContact(found);
                }
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue>
                  {pickedContact
                    ? `${pickedContact.name || pickedContact.phone}${pickedContact.name && pickedContact.phone ? ` (${pickedContact.phone})` : ""}`
                    : t("noContact")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{t("noContact")}</SelectItem>
                {contactOptions.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name || c.phone}
                    {c.name && c.phone ? ` · ${c.phone}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Notes */}
          <div className="space-y-1.5">
            <Label htmlFor="task-description">{t("descriptionLabel")}</Label>
            <Textarea
              id="task-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("descriptionPlaceholder")}
              rows={3}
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
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {isEdit ? t("saveChanges") : t("createButton")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
