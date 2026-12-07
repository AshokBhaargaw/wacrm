const POLL_INTERVAL_MS = 15_000;

declare global {
  var __wacrmScheduledPollerStarted: boolean | undefined;
  var __wacrmScheduledPollerBusy: boolean | undefined;
}

/**
 * Start a lightweight server-side poller in long-running Node.js runtimes
 * (local `next dev`, Docker, Hostinger, VPS) so scheduled 1-to-1 messages
 * are delivered even when no browser tab is open and without requiring an
 * external cron service. Serverless deployments should also call
 * `GET /api/whatsapp/scheduled/cron`.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (globalThis.__wacrmScheduledPollerStarted) return;
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    return;
  }

  globalThis.__wacrmScheduledPollerStarted = true;

  const tick = async () => {
    if (globalThis.__wacrmScheduledPollerBusy) return;
    globalThis.__wacrmScheduledPollerBusy = true;
    try {
      const { supabaseAdmin } = await import('@/lib/automations/admin-client');
      const { processDueScheduledMessages } = await import(
        '@/lib/whatsapp/scheduled-messages'
      );
      await processDueScheduledMessages(supabaseAdmin());
    } catch (err) {
      console.error(
        '[scheduled-messages-poller] tick failed:',
        err instanceof Error ? err.message : err,
      );
    } finally {
      globalThis.__wacrmScheduledPollerBusy = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, POLL_INTERVAL_MS);
  timer.unref?.();
}
