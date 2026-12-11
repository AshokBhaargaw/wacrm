import type { Notification } from '@/types';
import type { Translate } from '@/lib/i18n/translate';

/** Localize system notifications without rewriting stored text or personal names. */
export function notificationText(
  notification: Pick<Notification, 'type' | 'title' | 'body'>,
  names: { actor?: string | null; contact?: string | null; taskTitle?: string | null },
  t: Translate
): { title: string; body: string | undefined } {
  if (notification.type === 'task_due') {
    const fallbackTitle = notification.title.startsWith('Task due: ')
      ? notification.title.slice('Task due: '.length)
      : notification.title;
    const taskTitle = names.taskTitle?.trim() || fallbackTitle;
    return {
      title: t('taskDueTitle', { title: taskTitle }),
      body: notification.body,
    };
  }
  if (notification.type !== 'conversation_assigned') {
    return { title: notification.title, body: notification.body };
  }
  return {
    title: t('assignedTitle'),
    body: t('assignedBody', {
      actor: names.actor || t('unknownActor'),
      contact: names.contact || t('unknownContact'),
    }),
  };
}
