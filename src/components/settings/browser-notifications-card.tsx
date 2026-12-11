'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Bell, BellRing, CircleAlert, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useBrowserNotifyPref } from '@/hooks/use-browser-notifications';
import {
  BROWSER_NOTIFY_CHANGE_EVENT,
  getNotificationPermission,
  writeBrowserNotifyPref,
  type BrowserNotifyPermission,
} from '@/lib/notifications/browser-notify';
import {
  fetchPushStatus,
  isPushManagerSupported,
  showLocalNotification,
  subscribeToWebPush,
  unsubscribeFromWebPush,
} from '@/lib/notifications/push-client';

function subscribePermission(onChange: () => void): () => void {
  window.addEventListener('focus', onChange);
  document.addEventListener('visibilitychange', onChange);
  window.addEventListener(BROWSER_NOTIFY_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('focus', onChange);
    document.removeEventListener('visibilitychange', onChange);
    window.removeEventListener(BROWSER_NOTIFY_CHANGE_EVENT, onChange);
  };
}

const serverPermission = (): BrowserNotifyPermission => 'unsupported';

/**
 * "Browser notifications" card — device-scoped opt-in for desktop & Web Push
 * alerts (new customer messages + due task reminders). Persistence is
 * localStorage + push_subscriptions when PushManager is supported.
 */
export function BrowserNotificationsCard({ className }: { className?: string }) {
  const t = useTranslations('Settings.browserNotifications');
  const enabled = useBrowserNotifyPref();
  const permission = useSyncExternalStore(
    subscribePermission,
    getNotificationPermission,
    serverPermission,
  );
  const [requesting, setRequesting] = useState(false);
  const [pushConfigured, setPushConfigured] = useState(false);
  const [pushPublicKey, setPushPublicKey] = useState<string | null>(null);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);

  const supported = permission !== 'unsupported';
  const checked = enabled && permission === 'granted';

  useEffect(() => {
    let active = true;
    void fetchPushStatus().then((status) => {
      if (!active) return;
      setPushConfigured(status.configured);
      setPushPublicKey(status.publicKey);
      setPushSubscribed(status.subscribed);
      if (
        enabled &&
        permission === 'granted' &&
        status.configured &&
        status.publicKey &&
        !status.subscribed &&
        isPushManagerSupported()
      ) {
        void subscribeToWebPush(status.publicKey)
          .then(() => {
            if (active) setPushSubscribed(true);
          })
          .catch(() => {
            // Non-fatal: tab-level notifications still work.
          });
      }
    });
    return () => {
      active = false;
    };
  }, [enabled, permission]);

  const syncPushSubscription = async (enable: boolean) => {
    if (!pushConfigured || !pushPublicKey || !isPushManagerSupported()) return;
    if (enable) {
      await subscribeToWebPush(pushPublicKey);
      setPushSubscribed(true);
    } else {
      await unsubscribeFromWebPush();
      setPushSubscribed(false);
    }
  };

  const onToggle = async (next: boolean) => {
    if (!next) {
      writeBrowserNotifyPref(false);
      await syncPushSubscription(false).catch(() => {});
      return;
    }
    if (permission === 'granted') {
      writeBrowserNotifyPref(true);
      setRequesting(true);
      try {
        await syncPushSubscription(true);
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : t('pushSubscribeError'),
        );
      } finally {
        setRequesting(false);
      }
      return;
    }
    if (permission === 'denied') {
      toast.error(t('statusDenied'), { description: t('deniedHint') });
      return;
    }
    setRequesting(true);
    try {
      const result = await Notification.requestPermission();
      writeBrowserNotifyPref(result === 'granted');
      if (result === 'granted') {
        await syncPushSubscription(true).catch((err) => {
          toast.error(
            err instanceof Error ? err.message : t('pushSubscribeError'),
          );
        });
      } else if (result === 'denied') {
        toast.error(t('permissionDeniedToast'), { description: t('deniedHint') });
      }
    } finally {
      setRequesting(false);
    }
  };

  const sendTest = async () => {
    setSendingTest(true);
    try {
      if (pushSubscribed && pushConfigured) {
        const res = await fetch('/api/notifications/push/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: t('testTitle'),
            body: t('testBody'),
          }),
        });
        if (res.ok) {
          toast.success(t('pushTestSent'));
          return;
        }
      }
      await showLocalNotification(t('testTitle'), {
        body: t('testBody'),
        icon: '/icons/icon-192.png',
        tag: 'wacrm-test-notification',
        url: '/tasks',
      });
    } catch {
      toast.error(t('unsupported'));
    } finally {
      setSendingTest(false);
    }
  };

  const statusKey =
    permission === 'granted'
      ? pushSubscribed
        ? 'statusPushActive'
        : 'statusGranted'
      : permission === 'denied'
        ? 'statusDenied'
        : 'statusDefault';

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Bell className="size-4 text-muted-foreground" />
          {t('title')}
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!supported ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CircleAlert className="size-4 shrink-0" />
            {t('unsupported')}
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {t('toggleLabel')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {pushConfigured && isPushManagerSupported()
                    ? t('toggleDescPush')
                    : t('toggleDesc')}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {requesting && (
                  <Loader2 className="size-4 animate-spin text-muted-foreground" />
                )}
                <Switch
                  checked={checked}
                  onCheckedChange={(next) => void onToggle(next)}
                  disabled={requesting || permission === 'denied'}
                  aria-label={t('toggleLabel')}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>{t(statusKey)}</span>
              {checked && pushSubscribed && (
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                  {t('pushActive')}
                </span>
              )}
            </div>

            {permission === 'denied' && (
              <p className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
                <span>{t('deniedHint')}</span>
              </p>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void sendTest()}
              disabled={!checked || sendingTest}
            >
              {sendingTest ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <BellRing className="size-4" />
              )}
              {t('sendTest')}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
