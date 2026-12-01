import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import type { CleanupMeta } from "@/components/flow/composer";
import {
  addMessageTag,
  organizeMessageFn,
  sendMessage,
  setMessageReminder,
  setTaskDue,
} from "./flow.functions";
import { useActiveNotepadId } from "./use-notepad";
import { padWorkStart } from "./pad-activity";
import { usePadAfterSave } from "./use-pad-sync";
import { tagsKey } from "./use-tags";
import type { FlowMessage } from "./flow.server";
import { htmlToText } from "./rich-text";

type Page = { messages: FlowMessage[] } & Record<string, unknown>;

export type SendExtras = {
  tagIds?: string[];
  remindAt?: string | null;
  /** Set by Smart cleanup: makes the note a task due at this time. */
  dueAt?: string | null;
  dueIsFuzzy?: boolean;
  taskTagId?: string | null;
};

/**
 * Saves a note outside the stream (Today, Smart splits): send, then reminder,
 * tags and due date, then AI organizing in the background. Every list that
 * might show the note is refreshed afterwards.
 */
export function useSendNote() {
  const queryClient = useQueryClient();
  const notepadId = useActiveNotepadId();
  const send = useServerFn(sendMessage);
  const remind = useServerFn(setMessageReminder);
  const addTag = useServerFn(addMessageTag);
  const setDue = useServerFn(setTaskDue);
  const organize = useServerFn(organizeMessageFn);
  const updatePad = usePadAfterSave();

  const refresh = useCallback(() => {
    for (const key of [
      ["stream"],
      ["tasks"],
      ["reminders"],
      ["reminders-all"],
      ["view-counts"],
      ["today"],
      ["clients"],
    ]) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
    void queryClient.invalidateQueries({ queryKey: tagsKey(notepadId) });
  }, [queryClient, notepadId]);

  /** The home list shows the note the moment you send it; the real one replaces it. */
  const recentKey = ["today", "recent", notepadId ?? "none", "all"];
  const showNow = useCallback(
    (html: string, remindAt: string | null) => {
      const id = `temp-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      queryClient.setQueryData<Page>(recentKey, (current) =>
        current
          ? {
              ...current,
              messages: [
                ...current.messages,
                {
                  id,
                  type: "stream",
                  content: htmlToText(html),
                  content_html: html,
                  is_completed: false,
                  completed_at: null,
                  ai_status: "pending",
                  created_at: now,
                  updated_at: now,
                  edited_at: null,
                  parent_message_id: null,
                  ai_cleaned: false,
                  original_content: null,
                  original_content_html: null,
                  is_pinned: false,
                  pinned_at: null,
                  remind_at: remindAt,
                  reminder_dismissed_at: null,
                  tags: [],
                  tentativeTagIds: [],
                  suggestedTagIds: [],
                } as FlowMessage,
              ],
            }
          : current,
      );
      return () =>
        queryClient.setQueryData<Page>(recentKey, (current) =>
          current ? { ...current, messages: current.messages.filter((m) => m.id !== id) } : current,
        );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queryClient, notepadId],
  );

  return useCallback(
    async (html: string, cleanup: CleanupMeta, extras: SendExtras = {}) => {
      const undoShow = showNow(html, extras.remindAt ?? null);
      try {
        const saved = await send({
          data: {
            html,
            notepadId,
            originalHtml: cleanup?.originalHtml ?? null,
            cleanedHtml: cleanup?.cleanedHtml ?? null,
          },
        });
        padWorkStart(saved.id);
        const tagIds = [...(extras.tagIds ?? [])];
        if (extras.taskTagId && !tagIds.includes(extras.taskTagId)) tagIds.push(extras.taskTagId);
        for (const tagId of tagIds) {
          await addTag({ data: { messageId: saved.id, tagId } }).catch(() => undefined);
        }
        if (extras.remindAt) {
          await remind({ data: { id: saved.id, remindAt: extras.remindAt } }).catch(() => {
            toast.error("Saved, but the reminder couldn't be set");
          });
        }
        if (extras.dueAt) {
          await setDue({ data: { id: saved.id, dueAt: extras.dueAt } }).catch(() => undefined);
        }
        refresh();
        void organize({ data: { id: saved.id } })
          .catch(() => undefined)
          .finally(() => {
            refresh();
            updatePad(saved.id);
          });
        return saved;
      } catch (error) {
        undoShow();
        toast.error(error instanceof Error ? error.message : "Couldn't save that note");
        return null;
      }
    },
    [send, addTag, remind, setDue, organize, notepadId, refresh, updatePad, showNow],
  );
}
