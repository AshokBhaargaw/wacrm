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
  // Never start a background setInterval on serverless runtimes (e.g. Vercel
  // Fluid Compute / Lambda): containers freeze as soon as an HTTP response
  // finishes, suspending in-flight sends until an unrelated later request
  // thaws the container. Serverless deployments use /api/whatsapp/scheduled/cron
  // and /api/whatsapp/scheduled/process instead.
  if (
    process.env.VERCEL ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.NETLIFY
  ) {
    return;
  }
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
      const admin = supabaseAdmin();

      try {
        const { processDueScheduledMessages } = await import(
          '@/lib/whatsapp/scheduled-messages'
        );
        await processDueScheduledMessages(admin);
      } catch (err) {
        console.error(
          '[scheduled-messages-poller] tick failed:',
          err instanceof Error ? err.message : err,
        );
      }

      try {
        const { processDueTaskNotifications } = await import(
          '@/lib/tasks/due-notifications'
        );
        await processDueTaskNotifications(admin);
      } catch (err) {
        console.error(
          '[task-due-notifications-poller] tick failed:',
          err instanceof Error ? err.message : err,
        );
      }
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
