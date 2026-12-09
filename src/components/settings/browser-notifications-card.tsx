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

// `Notification.permission` has no change event of its own. Re-read it
// whenever the tab regains focus (the user may have flipped the site
// setting in the browser UI) and whenever our own preference changes
// (right after requestPermission resolves).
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
 * "Browser notifications" card — device-scoped opt-in for desktop
 * alerts about new customer messages (issue #516). Persistence is
 * localStorage; the browser's own permission grant is the real gate,
 * so the switch reads as off whenever that grant is missing.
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
      // If user already had notifications enabled and permission granted,
      // ensure this device's push subscription is synced to the server.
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
      // Also dispatches the change event, which refreshes `permission`.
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
    if (pushConfigured && pushSubscribed) {
      setSendingTest(true);
      try {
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
      } catch {
        // Fall through to local Notification fallback.
      } finally {
        setSendingTest(false);
      }
    }

    try {
      await showLocalNotification(t('testTitle'), {
        body: t('testBody'),
        icon: '/icons/icon-192.png',
        tag: 'wacrm-test-notification',
        url: '/inbox',
      });
    } catch {
      toast.error(t('unsupported'));
    }
  };

  const statusKey =
    permission === 'granted'
      ? 'statusGranted'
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
                  {pushConfigured ? t('toggleDescPush') : t('toggleDesc')}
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

            <p className="text-xs text-muted-foreground">
              {t(statusKey)}
              {checked && pushConfigured && pushSubscribed ? ` · ${t('pushActive')}` : ''}
            </p>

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
