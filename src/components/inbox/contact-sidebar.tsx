"use client";

import { useState, useEffect, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { usePresence } from "@/hooks/use-presence";
import { PresenceDot } from "@/components/presence/presence-dot";
import { presenceLabel } from "@/lib/presence";
import { resolveAssignmentResult } from "@/lib/inbox/assignment";
import { canSendMessages } from "@/lib/auth/roles";
import { cn } from "@/lib/utils";
import type {
  Contact,
  Conversation,
  ConversationStatus,
  Deal,
  ContactNote,
  Profile,
  Tag,
  Task,
} from "@/types";
import {
  Phone,
  Mail,
  Copy,
  Check,
  CheckSquare,
  Clock,
  CalendarClock,
  Loader2,
  Tag as TagIcon,
  DollarSign,
  StickyNote,
  Plus,
  X,
  ChevronDown,
  UserPlus,
  ExternalLink,
} from "lucide-react";
import { TaskFormDialog } from "@/components/tasks/task-form-dialog";
import { ScheduleMessageDialog } from "@/components/inbox/schedule-message-dialog";
import { getTaskBucket } from "@/lib/tasks/time";
import {
  scheduleFollowUpAtDueTime,
  scheduleTextMessage,
  type ConversationSessionTarget,
} from "@/lib/whatsapp/schedule-client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { format } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { getDateLocale } from "@/i18n/date-locale";
import { contactHandle, getWhatsAppWebUrl } from "@/lib/whatsapp/wa-identity";
import { addContactTag, deleteContactTag } from "@/lib/contacts/tag-api";
import {
  buildCacheKey,
  readLocalCache,
  readLruCacheItem,
  writeLocalCache,
  writeLruCacheItem,
} from "@/lib/cache/local-cache";

interface CachedContactSidebarData {
  deals: Deal[];
  notes: ContactNote[];
  contactTasks: Task[];
  tags: (Tag & { contact_tag_id: string })[];
  allTags: Tag[];
}

const STATUS_OPTIONS: { label: string; value: ConversationStatus; color: string }[] = [
  { label: "Open", value: "open", color: "text-primary" },
  { label: "Pending", value: "pending", color: "text-amber-400" },
  { label: "Closed", value: "closed", color: "text-muted-foreground" },
];

interface ContactSidebarProps {
  contact: Contact | null;
  conversationId?: string | null;
  conversation?: Conversation | null;
  onStatusChange?: (conversationId: string, status: ConversationStatus) => void;
  onAssignChange?: (
    conversationId: string,
    assignedAgentId: string | null,
  ) => void;
}

export function ContactSidebar({
  contact,
  conversationId = null,
  conversation = null,
  onStatusChange,
  onAssignChange,
}: ContactSidebarProps) {
  const tSidebar = useTranslations("Inbox.sidebar");
  const tTasks = useTranslations("Tasks");
  const tScheduled = useTranslations("Inbox.scheduled");
  const tInboxPage = useTranslations("Inbox.page");
  const dateLocale = getDateLocale(useLocale());
  const tThread = useTranslations("Inbox.messageThread");

  const { accountId, accountRole, user } = useAuth();
  const cacheScope = user?.id ?? null;
  const { getPresence, getRow, now } = usePresence();
  const canManageContactTags = accountRole ? canSendMessages(accountRole) : false;
  const [copied, setCopied] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profilesVersion, setProfilesVersion] = useState(0);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [notes, setNotes] = useState<ContactNote[]>([]);
  const [contactTasks, setContactTasks] = useState<Task[]>([]);
  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [resolvingScheduleId, setResolvingScheduleId] = useState<string | null>(null);
  const [schedulingState, setSchedulingState] = useState<{
    task: Task;
    target: ConversationSessionTarget;
  } | null>(null);
  const [tags, setTags] = useState<(Tag & { contact_tag_id: string })[]>([]);
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [savingTags, setSavingTags] = useState(false);
  const [newNote, setNewNote] = useState("");
  const [addingNote, setAddingNote] = useState(false);

  const fetchContactData = useCallback(async () => {
    if (!contact) return;

    if (cacheScope) {
      const cached = readLruCacheItem<CachedContactSidebarData>(
        buildCacheKey(cacheScope, "contact-sidebar"),
        contact.id,
      );
      if (cached) {
        setDeals(cached.deals);
        setNotes(cached.notes);
        setContactTasks(cached.contactTasks);
        setTags(cached.tags);
        setAllTags(cached.allTags);
      }
    }

    const supabase = createClient();

    // Fetch deals, notes, tasks, and tags in parallel
    const [dealsRes, notesRes, tasksRes, tagsRes, allTagsRes] = await Promise.all([
      supabase
        .from("deals")
        .select("*, stage:pipeline_stages(*)")
        .eq("contact_id", contact.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("contact_notes")
        .select("*")
        .eq("contact_id", contact.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("tasks")
        .select("*")
        .eq("contact_id", contact.id)
        .eq("status", "pending")
        .order("due_at", { ascending: true }),
      supabase
        .from("contact_tags")
        .select("id, tag_id, tags(*)")
        .eq("contact_id", contact.id),
      supabase.from("tags").select("*").order("name"),
    ]);

    const nextDeals = (dealsRes.data as Deal[] | null) ?? null;
    const nextNotes = (notesRes.data as ContactNote[] | null) ?? null;
    const nextTasks = (tasksRes.data as Task[] | null) ?? null;
    const nextAllTags = (allTagsRes.data as Tag[] | null) ?? null;
    const nextMappedTags = tagsRes.data
      ? tagsRes.data
          .filter((ct: Record<string, unknown>) => ct.tags)
          .map((ct: Record<string, unknown>) => ({
            ...(ct.tags as Tag),
            contact_tag_id: ct.id as string,
          }))
      : null;

    if (nextDeals) setDeals(nextDeals);
    if (nextNotes) setNotes(nextNotes);
    if (nextTasks) setContactTasks(nextTasks);
    if (nextAllTags) setAllTags(nextAllTags);
    if (nextMappedTags) setTags(nextMappedTags);

    if (cacheScope && nextDeals && nextNotes && nextTasks && nextMappedTags && nextAllTags) {
      writeLruCacheItem<CachedContactSidebarData>(
        buildCacheKey(cacheScope, "contact-sidebar"),
        contact.id,
        {
          deals: nextDeals,
          notes: nextNotes,
          contactTasks: nextTasks,
          tags: nextMappedTags,
          allTags: nextAllTags,
        },
        25,
      );
    }
  }, [contact, cacheScope]);

  // Load on contact change. setContactData/setTags run inside async
  // Supabase callbacks, not synchronously in the effect body.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchContactData();
  }, [fetchContactData]);

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    (async () => {
      if (cacheScope) {
        const cachedProfiles = readLocalCache<Profile[]>(
          buildCacheKey(cacheScope, "profiles"),
        );
        if (cachedProfiles) setProfiles(cachedProfiles);
      }
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .order("full_name");
      if (cancelled) return;
      if (error) {
        console.error("Failed to fetch profiles:", error);
        return;
      }
      const rows = (data as Profile[]) ?? [];
      setProfiles(rows);
      if (cacheScope) {
        writeLocalCache(buildCacheKey(cacheScope, "profiles"), rows);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profilesVersion, cacheScope]);

  const handleStatusChange = useCallback(
    async (status: ConversationStatus) => {
      if (!conversation) return;

      const supabase = createClient();
      await supabase
        .from("conversations")
        .update({ status })
        .eq("id", conversation.id);

      onStatusChange?.(conversation.id, status);
    },
    [conversation, onStatusChange],
  );

  const handleAssignChange = useCallback(
    async (agentId: string | null) => {
      if (!conversation) return;

      const supabase = createClient();
      const { data, error } = await supabase
        .from("conversations")
        .update({ assigned_agent_id: agentId })
        .eq("id", conversation.id)
        .select("assigned_agent_id")
        .single();

      if (error) {
        console.error("Failed to update assignment:", error);
        toast.error(tThread("assignmentUpdateFailed"));
        return;
      }

      const { assignedAgentId, rejected } = resolveAssignmentResult(
        agentId,
        data?.assigned_agent_id,
      );
      if (rejected) {
        toast.error(tThread("assigneeNoLongerMember"));
        setProfilesVersion((v) => v + 1);
      }

      onAssignChange?.(conversation.id, assignedAgentId);
    },
    [conversation, onAssignChange, tThread],
  );

  useEffect(() => {
    if (!accountId || !contact?.id) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`contact-sidebar-tasks:${accountId}:${contact.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "tasks",
          filter: `account_id=eq.${accountId}`,
        },
        () => {
          void fetchContactData();
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [accountId, contact?.id, fetchContactData]);

  const handleCompleteTask = useCallback(
    async (task: Task) => {
      setBusyTaskId(task.id);
      try {
        const res = await fetch(`/api/tasks/${task.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "completed" }),
        });
        if (!res.ok) {
          toast.error(tTasks("actions.updateFailed"));
          return;
        }
        setContactTasks((prev) => prev.filter((item) => item.id !== task.id));
        toast.success(tSidebar("taskCompleted"));
      } catch {
        toast.error(tTasks("actions.updateFailed"));
      } finally {
        setBusyTaskId(null);
      }
    },
    [tSidebar, tTasks],
  );

  const openScheduleForTask = useCallback(
    async (task: Task) => {
      if (!contact?.id) return;
      setResolvingScheduleId(task.id);
      try {
        const res = await scheduleFollowUpAtDueTime({
          supabase: createClient(),
          task,
          contactId: contact.id,
          knownConversationId: conversationId,
        });
        if (res.status === "no_conversation") {
          toast.error(tInboxPage("noConversationForContact"));
          return;
        }
        if (res.status === "error") {
          toast.error(tScheduled("scheduleFailed", { reason: res.reason }));
          return;
        }
        if (res.status === "needs_future_time") {
          setSchedulingState({ task, target: res.target });
          return;
        }
        toast.success(tScheduled("scheduledToast"));
      } finally {
        setResolvingScheduleId(null);
      }
    },
    [contact?.id, conversationId, tInboxPage, tScheduled],
  );

  const handleConfirmScheduleTask = useCallback(
    async (scheduledAtIso: string) => {
      if (!schedulingState) return false;
      const result = await scheduleTextMessage({
        conversationId: schedulingState.target.conversationId,
        text: schedulingState.task.title,
        scheduledAtIso,
      });
      if (!result.ok) {
        toast.error(tScheduled("scheduleFailed", { reason: result.reason }));
        return false;
      }
      toast.success(tScheduled("scheduledToast"));
      return true;
    },
    [schedulingState, tScheduled],
  );

  const handleToggleTag = useCallback(async (tagId: string) => {
    if (!contact || savingTags) return;
    const assignedTag = tags.find((tag) => tag.id === tagId);
    setSavingTags(true);
    try {
      if (assignedTag) await deleteContactTag(contact.id, tagId);
      else await addContactTag(contact.id, tagId);
      await fetchContactData();
    } catch (error) {
      console.error("Failed to update contact tags from inbox:", error);
      toast.error(
        error instanceof Error ? error.message : tSidebar("tagUpdateFailed"),
      );
    } finally {
      setSavingTags(false);
    }
  }, [contact, fetchContactData, savingTags, tags, tSidebar]);

  const handleCopyPhone = useCallback(async () => {
    // Copies whatever the row displays — a BSUID-only contact has no
    // phone number to copy, but its @username still identifies them.
    const handle = contact ? contactHandle(contact) : '';
    if (!handle) return;
    await navigator.clipboard.writeText(handle);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    // Dep is the whole `contact` object (not `contact?.phone`) so the
    // React Compiler's inference agrees with the manual dep list —
    // fixes the `preserve-manual-memoization` lint error.
  }, [contact]);

  const handleAddNote = useCallback(async () => {
    if (!contact || !newNote.trim()) return;
    if (!accountId) return;
    setAddingNote(true);

    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;

    const { data, error } = await supabase
      .from("contact_notes")
      .insert({
        contact_id: contact.id,
        account_id: accountId,
        user_id: user?.id,
        note_text: newNote.trim(),
      })
      .select()
      .single();

    if (!error && data) {
      setNotes((prev) => [data, ...prev]);
      setNewNote("");
    }
    setAddingNote(false);
  }, [contact, newNote, accountId]);

  if (!contact) {
    return (
      <div className="flex h-full w-70 items-center justify-center border-l border-border bg-card">
        <p className="text-sm text-muted-foreground">{tThread("selectConversation")}</p>
      </div>
    );
  }

  const displayName = contact.name || contactHandle(contact);
  const initials = displayName.charAt(0).toUpperCase();
  const whatsappWebUrl = getWhatsAppWebUrl(contact);
  const currentStatus = conversation
    ? STATUS_OPTIONS.find((s) => s.value === conversation.status)
    : undefined;
  const assignedAgentId = conversation?.assigned_agent_id ?? null;
  const currentAssignee = profiles.find((p) => p.user_id === assignedAgentId);
  const assignLabel = assignedAgentId
    ? (currentAssignee?.full_name ?? tThread("assigned"))
    : tThread("assign");

  return (
    <div className="flex h-full w-70 flex-col border-l border-border bg-card">
      <ScrollArea className="flex-1">
        <div className="p-4">
          {/* Contact Info */}
          <div className="flex flex-col items-center text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted text-lg font-semibold text-foreground">
              {contact.avatar_url ? (
                <img
                  src={contact.avatar_url}
                  alt={displayName}
                  className="h-16 w-16 rounded-full object-cover"
                />
              ) : (
                initials
              )}
            </div>
            <h3 className="mt-3 text-sm font-semibold text-foreground">
              {displayName}
            </h3>
            {contact.company && (
              <p className="text-xs text-muted-foreground">{contact.company}</p>
            )}
          </div>

          {/* Phone */}
          <div className="mt-4 space-y-2">
            <button
              onClick={handleCopyPhone}
              style={{ cursor: "pointer" }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted"
            >
              <Phone className="h-4 w-4 text-muted-foreground" />
              <span className="flex-1 text-left">
                {contactHandle(contact)}
              </span>
              {copied ? (
                <Check className="h-3 w-3 text-primary" />
              ) : (
                <Copy className="h-3 w-3 text-muted-foreground" />
              )}
            </button>

            {contact.email && (
              <div className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground">
                <Mail className="h-4 w-4 text-muted-foreground" />
                <span className="truncate">{contact.email}</span>
              </div>
            )}

            {whatsappWebUrl ? (
              <a
                href={whatsappWebUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-primary/10 hover:text-primary"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-primary" />
                <span className="flex-1 text-left">
                  {tThread("openInWhatsAppWeb")}
                </span>
              </a>
            ) : (
              <button
                type="button"
                disabled
                title={tThread("noPhoneForWhatsAppWeb")}
                className="flex w-full cursor-not-allowed items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs font-medium text-muted-foreground opacity-60"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                <span className="flex-1 text-left">
                  {tThread("openInWhatsAppWeb")}
                </span>
              </button>
            )}
          </div>

          {conversation && (
            <>
              {/* Divider */}
              <div className="my-4 border-t border-border" />

              {/* Conversation Status & Assignee */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                    {tThread("status")}
                  </span>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      style={{ cursor: "pointer" }}
                      className={cn(
                        "inline-flex h-7 items-center justify-center gap-1 rounded-md px-2 text-xs font-medium transition-colors hover:bg-muted",
                        currentStatus?.color ?? "text-muted-foreground",
                      )}
                    >
                      {currentStatus
                        ? tThread(`status${currentStatus.label}`)
                        : tThread("status")}
                      <ChevronDown className="h-3 w-3" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="border-border bg-popover"
                    >
                      {STATUS_OPTIONS.map((opt) => (
                        <DropdownMenuItem
                          key={opt.value}
                          onClick={() => handleStatusChange(opt.value)}
                          className={cn("text-sm", opt.color)}
                        >
                          {tThread(`status${opt.label}`)}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                    {tThread("assignee")}
                  </span>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      style={{ cursor: "pointer" }}
                      className={cn(
                        "inline-flex h-7 max-w-[155px] items-center justify-center gap-1 rounded-md px-2 text-xs font-medium transition-colors hover:bg-muted",
                        assignedAgentId
                          ? "text-primary"
                          : "text-muted-foreground",
                      )}
                    >
                      <UserPlus className="h-3 w-3 shrink-0" />
                      <span className="truncate">{assignLabel}</span>
                      <ChevronDown className="h-3 w-3 shrink-0" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="border-border bg-popover"
                    >
                      {profiles.length === 0 ? (
                        <DropdownMenuItem
                          disabled
                          className="text-sm text-muted-foreground"
                        >
                          {tThread("noTeammates")}
                        </DropdownMenuItem>
                      ) : (
                        profiles.map((p) => {
                          const isSelected = p.user_id === assignedAgentId;
                          const presence = getPresence(p.user_id);
                          return (
                            <DropdownMenuItem
                              key={p.id}
                              onClick={() => handleAssignChange(p.user_id)}
                              className={cn(
                                "text-sm",
                                isSelected
                                  ? "text-primary"
                                  : "text-popover-foreground",
                              )}
                            >
                              <PresenceDot
                                status={presence}
                                label={presenceLabel(
                                  presence,
                                  getRow(p.user_id)?.last_seen_at ?? null,
                                  now,
                                )}
                                className="mr-2"
                              />
                              <span className="flex-1">
                                {p.full_name}
                                {p.user_id === user?.id ? tThread("me") : ""}
                              </span>
                              {isSelected && <Check className="ml-2 h-3 w-3" />}
                            </DropdownMenuItem>
                          );
                        })
                      )}
                      {assignedAgentId && (
                        <>
                          <DropdownMenuSeparator className="bg-border" />
                          <DropdownMenuItem
                            onClick={() => handleAssignChange(null)}
                            className="text-sm text-muted-foreground"
                          >
                            {tThread("unassign")}
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            </>
          )}

          {/* Divider */}
          <div className="my-4 border-t border-border" />

          {/* Tags */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <TagIcon className="h-3 w-3" />
                {tSidebar("tags")}
              </div>
              {canManageContactTags && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    disabled={savingTags}
                    style={{ cursor: savingTags ? "not-allowed" : "pointer" }}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/10 disabled:opacity-50"
                  >
                    <Plus className="h-3 w-3" />
                    {tSidebar("addTags")}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56 border-border bg-popover">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel className="text-xs text-muted-foreground">
                        {tSidebar("availableTags")}
                      </DropdownMenuLabel>
                      {allTags.length === 0 ? (
                        <DropdownMenuItem disabled className="text-xs text-muted-foreground">
                          {tSidebar("noAvailableTags")}
                        </DropdownMenuItem>
                      ) : (
                        allTags.map((tag) => (
                          <DropdownMenuCheckboxItem
                            key={tag.id}
                            checked={tags.some((assigned) => assigned.id === tag.id)}
                            onCheckedChange={() => void handleToggleTag(tag.id)}
                            disabled={savingTags}
                            style={{ cursor: savingTags ? "default" : "pointer" }}
                            className="text-sm text-popover-foreground"
                          >
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: tag.color }}
                            />
                            <span className="truncate">{tag.name}</span>
                          </DropdownMenuCheckboxItem>
                        ))
                      )}
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {tags.length === 0 ? (
                <p className="px-1 text-xs text-muted-foreground">{tSidebar("noTags")}</p>
              ) : (
                tags.map((tag) => (
                  <span
                    key={tag.contact_tag_id}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: `${tag.color}20`,
                      color: tag.color,
                    }}
                  >
                    <span>{tag.name}</span>
                    {canManageContactTags && (
                      <button
                        type="button"
                        aria-label={tSidebar("removeTag", { tag: tag.name })}
                        title={tSidebar("removeTag", { tag: tag.name })}
                        onClick={() => void handleToggleTag(tag.id)}
                        disabled={savingTags}
                        style={{ cursor: savingTags ? "default" : "pointer" }}
                        className="rounded-full opacity-70 transition-opacity hover:opacity-100 disabled:opacity-40"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </span>
                ))
              )}
            </div>
          </div>

          {/* Divider */}
          <div className="my-4 border-t border-border" />

          {/* Tasks */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <CheckSquare className="h-3 w-3" />
                {tSidebar("tasks")}
              </div>
              {canManageContactTags && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingTask(null);
                    setTaskDialogOpen(true);
                  }}
                  style={{ cursor: "pointer" }}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
                >
                  <Plus className="h-3 w-3" />
                  {tSidebar("addTask")}
                </button>
              )}
            </div>

            <div className="mt-2 space-y-2">
              {contactTasks.length === 0 ? (
                <p className="px-1 text-xs text-muted-foreground">
                  {tSidebar("noTasks")}
                </p>
              ) : (
                contactTasks.map((task) => {
                  const bucket = getTaskBucket(task);
                  const isOverdue = bucket === "overdue";
                  const isToday = bucket === "today";
                  return (
                    <div
                      key={task.id}
                      className="flex items-start gap-2 rounded-lg bg-muted px-2.5 py-2"
                    >
                      <button
                        type="button"
                        disabled={!canManageContactTags || busyTaskId === task.id}
                        onClick={() => void handleCompleteTask(task)}
                        aria-label={tTasks("actions.markComplete")}
                        title={tTasks("actions.markComplete")}
                        className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-muted-foreground/50 bg-background transition-colors hover:border-primary disabled:opacity-50"
                      />
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          disabled={!canManageContactTags}
                          onClick={() => {
                            setEditingTask(task);
                            setTaskDialogOpen(true);
                          }}
                          className="w-full min-w-0 text-left"
                        >
                          <p className="truncate text-xs font-medium text-foreground">
                            {task.title}
                          </p>
                          {task.description && (
                            <p className="truncate text-[10px] text-muted-foreground">
                              {task.description}
                            </p>
                          )}
                          <p
                            className={cn(
                              "mt-0.5 flex items-center gap-1 text-[10px]",
                              isOverdue
                                ? "font-medium text-destructive"
                                : isToday
                                  ? "font-medium text-amber-600 dark:text-amber-400"
                                  : "text-muted-foreground",
                            )}
                          >
                            <Clock className="h-2.5 w-2.5 shrink-0" />
                            <span>
                              {format(new Date(task.due_at), "PPp", {
                                locale: dateLocale,
                              })}
                            </span>
                          </p>
                        </button>

                        {canManageContactTags && (
                          <button
                            type="button"
                            disabled={resolvingScheduleId === task.id}
                            onClick={() => void openScheduleForTask(task)}
                            style={{ cursor: resolvingScheduleId === task.id ? "default" : "pointer" }}
                            className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-border bg-background/70 px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-primary/10 hover:text-primary disabled:opacity-50"
                          >
                            {resolvingScheduleId === task.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <CalendarClock className="h-3 w-3 text-primary" />
                            )}
                            {tTasks("actions.scheduleMessage")}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Divider */}
          <div className="my-4 border-t border-border" />

          {/* Active Deals */}
          <div>
            <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              <DollarSign className="h-3 w-3" />
              {tSidebar("deals")}
            </div>
            <div className="mt-2 space-y-2">
              {deals.length === 0 ? (
                <p className="px-1 text-xs text-muted-foreground">{tSidebar("noDeals")}</p>
              ) : (
                deals.map((deal) => (
                  <div
                    key={deal.id}
                    className="rounded-lg bg-muted px-3 py-2"
                  >
                    <p className="text-sm font-medium text-foreground">
                      {deal.title}
                    </p>
                    <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                      <span>
                        {deal.currency ?? "$"}
                        {deal.value.toLocaleString()}
                      </span>
                      {deal.stage && (
                        <span
                          className="rounded-full px-1.5 py-0.5 text-[10px]"
                          style={{
                            backgroundColor: `${deal.stage.color}20`,
                            color: deal.stage.color,
                          }}
                        >
                          {deal.stage.name}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Divider */}
          <div className="my-4 border-t border-border" />

          {/* Notes */}
          <div>
            <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              <StickyNote className="h-3 w-3" />
              {tSidebar("notes")}
            </div>
            <div className="mt-2">
              <div className="flex gap-2">
                <textarea
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder={tSidebar("addNotePlaceholder")}
                  rows={2}
                  className="flex-1 resize-none rounded-lg border border-border bg-muted px-3 py-2 text-xs text-foreground placeholder-muted-foreground outline-none focus:border-primary/50"
                />
                <Button
                  size="sm"
                  className="h-auto bg-primary px-2 hover:bg-primary/90"
                  onClick={handleAddNote}
                  disabled={!newNote.trim() || addingNote}
                >
                  <Plus className="h-3 w-3" />
                </Button>
              </div>

              <div className="mt-2 space-y-2">
                {notes.map((note) => (
                  <div
                    key={note.id}
                    className="rounded-lg bg-muted px-3 py-2"
                  >
                    <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                      {note.note_text}
                    </p>
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      {format(new Date(note.created_at), "PP HH:mm", { locale: dateLocale })}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </ScrollArea>

      <TaskFormDialog
        open={taskDialogOpen}
        onOpenChange={(open) => {
          setTaskDialogOpen(open);
          if (!open) setEditingTask(null);
        }}
        task={editingTask}
        defaultContact={contact}
        onSaved={(saved) => {
          setContactTasks((prev) => {
            if (saved.status === "completed") {
              return prev.filter((item) => item.id !== saved.id);
            }
            const idx = prev.findIndex((item) => item.id === saved.id);
            const next = idx === -1 ? [...prev, saved] : prev.map((item) => (item.id === saved.id ? saved : item));
            return next.sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));
          });
        }}
      />

      <ScheduleMessageDialog
        open={!!schedulingState}
        onOpenChange={(open) => {
          if (!open) setSchedulingState(null);
        }}
        previewText={schedulingState?.task.title ?? ""}
        initialScheduledAt={schedulingState?.task.due_at ?? null}
        sessionExpiresAt={schedulingState?.target.sessionExpiresAt ?? null}
        onConfirm={handleConfirmScheduleTask}
      />
    </div>
  );
}
